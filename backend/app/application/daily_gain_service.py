from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

import httpx
from sqlalchemy.exc import SQLAlchemyError

from app.core.market_calendar import current_session, is_trading_day
from app.core.ttl_cache import SingleFlightCache
from app.infrastructure.market_data.price_store import quote_is_fresh, shared_price_store
from app.domain.common import Money
from app.domain.portfolio.entities import Holding, is_cash_equivalent
from app.infrastructure.market_data.yahoo_finance import (
    DAILY_QUOTE_RANGE,
    MarketDataUnavailableError,
    SecurityMarketSnapshot,
    YahooFinanceProvider,
    is_market_data_symbol,
    normalize_market_symbol,
)

logger = logging.getLogger(__name__)
_CENTS = Decimal("0.01")
# Market data failures that mean "no quote for this symbol right now".
_QUOTE_ERRORS = (MarketDataUnavailableError, httpx.HTTPError, ValueError, KeyError, TypeError)


QUOTE_CACHE_SECONDS = 60.0


class QuoteCache(SingleFlightCache):
    """Keeps each symbol's quote for a minute and lets one request fetch it.

    Prices are public and the same for every user, so one cache serves all of
    them: without it every dashboard load waited seconds on Yahoo for every
    holding, and many users at once got Yahoo throttling. A miss is cached too,
    so an unknown symbol is not retried on every request.
    """

    def __init__(self, ttl_seconds: float = QUOTE_CACHE_SECONDS) -> None:
        super().__init__(ttl_seconds, on_error=_QUOTE_ERRORS)


# Shared by every request in this server process (live Yahoo prices only;
# tests that pass their own provider get a private cache).
_SHARED_QUOTE_CACHE = QuoteCache()


@dataclass(frozen=True)
class HoldingDailyGain:
    amount: Money
    percent: Decimal


@dataclass(frozen=True)
class AccountDailyGain:
    account_id: UUID
    account_name: str
    amount: Money
    percent: Decimal


@dataclass(frozen=True)
class DailyGainSummary:
    holding_gains: dict[UUID, HoldingDailyGain]
    total: Money
    total_percent: Decimal
    by_account: tuple[AccountDailyGain, ...]
    current_prices: dict[str, Decimal]
    price_changes: dict[str, tuple[Decimal, Decimal]]


@dataclass(frozen=True)
class _DailyQuote:
    """The latest price of a security and the trading session it belongs to.

    ``prior_close`` is the close (or NAV) of the trading session immediately
    before ``session``. A mutual fund's ``session`` is the date of its latest
    published NAV, so it lags the market until that day's NAV is released.
    """

    current_price: Decimal
    session: date
    prior_close: Decimal

    def change_for(self, display_session: date) -> Decimal:
        # A new session (9:30 a.m. ET) resets the change to zero until this
        # security reports a price for it: the first trade for a stock or
        # ETF, the evening NAV for a mutual fund.
        if self.session < display_session:
            return Decimal("0")
        return self.current_price - self.prior_close


class DailyGainService:
    """Compute "Today's Gain/Loss" and price "Change" the way brokerages display them.

    Figures belong to the current display session: the latest NYSE trading day
    whose 9:30 a.m. Eastern open has passed. They persist through the evening,
    overnight, weekends and market holidays, and reset to zero only when the
    next trading session opens.
    """

    def __init__(self, provider: YahooFinanceProvider | None = None) -> None:
        self._provider = provider or YahooFinanceProvider()
        self._quote_cache = _SHARED_QUOTE_CACHE if provider is None else QuoteCache(ttl_seconds=0)
        # Live prices are read from the database (kept current by the scheduled
        # refresher); tests that pass their own provider skip the database.
        self._price_store = shared_price_store() if provider is None else None

    def summarize(
        self,
        holdings: list[Holding],
        *,
        account_id: UUID | None = None,
        quotes: dict[str, _DailyQuote] | None = None,
        previous_values: dict[tuple[UUID, UUID], Decimal] | None = None,
        now: datetime | None = None,
    ) -> DailyGainSummary:
        display_session = current_session(now)
        scoped_holdings = holdings
        if account_id is not None:
            scoped_holdings = [holding for holding in holdings if holding.account_id == account_id]

        resolved_quotes = quotes
        if resolved_quotes is None:
            resolved_quotes = (
                self._fetch_quotes(scoped_holdings)
                if any(not is_cash_equivalent(holding.security) for holding in scoped_holdings)
                else {}
            )

        holding_gains: dict[UUID, HoldingDailyGain] = {}
        account_amounts: dict[UUID, Decimal] = {}
        account_previous_values: dict[UUID, Decimal] = {}
        account_names: dict[UUID, str] = {}

        for holding in scoped_holdings:
            account_names[holding.account_id] = holding.account_name
            gain, previous_value, percent = self._holding_gain(
                holding,
                resolved_quotes,
                previous_values or {},
                display_session,
            )
            holding_gains[holding.id] = HoldingDailyGain(
                amount=Money(gain, holding.market_value.currency),
                percent=percent,
            )
            account_amounts[holding.account_id] = account_amounts.get(holding.account_id, Decimal("0")) + gain
            account_previous_values[holding.account_id] = (
                account_previous_values.get(holding.account_id, Decimal("0")) + previous_value
            )

        total_amount = sum(account_amounts.values(), Decimal("0"))
        total_previous_value = sum(account_previous_values.values(), Decimal("0"))
        by_account = tuple(
            AccountDailyGain(
                account_id=account_key,
                account_name=account_names[account_key],
                amount=Money(account_amounts[account_key]).rounded(),
                percent=_percent(account_amounts[account_key], account_previous_values[account_key]),
            )
            for account_key in sorted(account_amounts, key=lambda key: account_names[key])
        )

        price_changes: dict[str, tuple[Decimal, Decimal]] = {}
        for symbol, quote in resolved_quotes.items():
            change = quote.change_for(display_session)
            base = quote.current_price - change
            price_changes[symbol] = (change, _percent(change, base))

        return DailyGainSummary(
            holding_gains=holding_gains,
            total=Money(total_amount).rounded(),
            total_percent=_percent(total_amount, total_previous_value),
            by_account=by_account,
            current_prices={symbol: quote.current_price for symbol, quote in resolved_quotes.items()},
            price_changes=price_changes,
        )

    def _holding_gain(
        self,
        holding: Holding,
        quotes: dict[str, _DailyQuote],
        previous_values: dict[tuple[UUID, UUID], Decimal],
        display_session: date,
    ) -> tuple[Decimal, Decimal, Decimal]:
        """Return (gain, value at the prior session's close, percent)."""
        if is_cash_equivalent(holding.security):
            return Decimal("0"), holding.market_value.amount, Decimal("0")

        snapshot_is_current = current_session(holding.as_of) == display_session

        # A brokerage's own statement figure (e.g. Fidelity's positions CSV)
        # is authoritative, but only for the session in which it was taken.
        # Plaid's equivalent field is not session-dated, so live quotes win.
        if (
            holding.imported_daily_gain_loss is not None
            and not _is_plaid_holding(holding)
            and snapshot_is_current
        ):
            gain = holding.imported_daily_gain_loss.amount
            previous_value = (holding.market_value.amount - gain).quantize(_CENTS)
            percent = holding.imported_daily_gain_loss_percent
            if percent is None:
                percent = _percent(gain, previous_value)
            return gain, previous_value, percent

        quote = quotes.get(normalize_market_symbol(holding.security.symbol))
        if quote is not None:
            change = quote.change_for(display_session)
            gain = (change * holding.quantity).quantize(_CENTS)
            previous_value = ((quote.current_price - change) * holding.quantity).quantize(_CENTS)
            return gain, previous_value, _percent(gain, previous_value)

        # Without a market quote, fall back to the change from the previous
        # day's stored snapshot, but never carry it into a later session.
        previous_value = previous_values.get((holding.account_id, holding.security.id))
        if previous_value is not None and snapshot_is_current:
            gain = (holding.market_value.amount - previous_value).quantize(_CENTS)
            return gain, previous_value, _percent(gain, previous_value)
        return Decimal("0"), holding.market_value.amount, Decimal("0")

    def _fetch_quotes(self, holdings: list[Holding]) -> dict[str, _DailyQuote]:
        symbols: dict[str, bool] = {}
        for holding in holdings:
            if is_cash_equivalent(holding.security) or not is_market_data_symbol(holding.security.symbol):
                continue
            symbol = normalize_market_symbol(holding.security.symbol)
            symbols[symbol] = symbols.get(symbol, False) or _is_mutual_fund(holding)
        if not symbols:
            return {}

        quotes: dict[str, _DailyQuote] = {}
        missing = dict(symbols)
        if self._price_store is not None:
            try:
                stored = self._price_store.quotes(symbols.items())
            except SQLAlchemyError:
                # Stored prices are a speed-up; fetch live if they can't be read.
                logger.warning("Stored quotes could not be read", exc_info=True)
                stored = {}
            for symbol, is_fund in symbols.items():
                row = stored.get((symbol, is_fund))
                if row is not None and quote_is_fresh(row.fetched_at):
                    quotes[symbol] = _DailyQuote(
                        current_price=row.current_price, session=row.session, prior_close=row.prior_close
                    )
                    missing.pop(symbol, None)
        if not missing:
            return quotes
        with ThreadPoolExecutor(max_workers=min(8, len(missing))) as executor:
            futures = {
                executor.submit(self._cached_quote, symbol, is_fund): symbol
                for symbol, is_fund in missing.items()
            }
            for future in as_completed(futures):
                try:
                    quote = future.result()
                except _QUOTE_ERRORS:
                    # One unpriceable symbol (delisted, private, unknown to
                    # the provider) must never take down the whole dashboard.
                    continue
                if quote is not None:
                    quotes[futures[future]] = quote
        return quotes

    def _cached_quote(self, symbol: str, daily_only: bool = False) -> _DailyQuote | None:
        return self._quote_cache.get_or_fetch(
            (symbol, daily_only), lambda: self._fetch_and_store_quote(symbol, daily_only)
        )

    def _fetch_and_store_quote(self, symbol: str, daily_only: bool = False) -> _DailyQuote | None:
        quote = self._fetch_quote(symbol, daily_only)
        if quote is not None and self._price_store is not None:
            try:
                self._price_store.save_quote(
                    symbol, daily_only, quote.current_price, quote.session, quote.prior_close
                )
            except SQLAlchemyError:
                logger.warning("A quote could not be stored", exc_info=True)
        return quote

    def refresh_quotes(self, symbols: dict[str, bool]) -> int:
        """Fetch and store current quotes for these symbols (used by the scheduler)."""
        refreshed = 0
        for symbol, daily_only in symbols.items():
            try:
                if self._fetch_and_store_quote(symbol, daily_only) is not None:
                    refreshed += 1
            except _QUOTE_ERRORS:
                continue
        return refreshed

    def _fetch_quote(self, symbol: str, daily_only: bool = False) -> _DailyQuote | None:
        fetch_intraday = getattr(self._provider, "fetch_intraday_security", None)
        if callable(fetch_intraday) and not daily_only:
            try:
                return _quote_from_intraday(fetch_intraday(symbol))
            except _QUOTE_ERRORS:
                # Securities without intraday bars (and pre-market requests
                # that return no bars) fall back to the daily series.
                pass
        return _quote_from_daily(self._provider.fetch_security(symbol, range_=DAILY_QUOTE_RANGE))


def _quote_from_intraday(snapshot: SecurityMarketSnapshot) -> _DailyQuote | None:
    if not snapshot.history:
        return None
    latest = snapshot.history[-1]
    return _DailyQuote(
        current_price=latest.close,
        session=latest.date,
        prior_close=snapshot.previous_close,
    )


def _quote_from_daily(snapshot: SecurityMarketSnapshot) -> _DailyQuote | None:
    """Build a quote from once-daily bars (mutual-fund NAVs, or a stock fallback)."""
    closes: dict[date, Decimal] = {}
    for point in snapshot.history:
        if is_trading_day(point.date):
            closes[point.date] = point.close
    sessions = sorted(closes)
    if not sessions:
        return None

    latest = sessions[-1]
    # Yahoo's quote metadata can carry a newer price (e.g. a just-published
    # NAV) than its last daily bar.
    if (
        snapshot.quote_date is not None
        and snapshot.quote_date > latest
        and is_trading_day(snapshot.quote_date)
    ):
        return _DailyQuote(
            current_price=snapshot.current_price,
            session=snapshot.quote_date,
            prior_close=closes[latest],
        )
    prior_close = closes[sessions[-2]] if len(sessions) >= 2 else snapshot.previous_close
    current_price = (
        snapshot.current_price
        if snapshot.quote_date in (None, latest)
        else closes[latest]
    )
    return _DailyQuote(current_price=current_price, session=latest, prior_close=prior_close)


def _percent(amount: Decimal, base: Decimal) -> Decimal:
    return (amount / base) * Decimal("100") if base else Decimal("0")


def _is_plaid_holding(holding: Holding) -> bool:
    provider = holding.provider.strip().lower()
    return provider == "fidelity_access" or "plaid" in provider


def _is_mutual_fund(holding: Holding) -> bool:
    security_type = holding.security.security_type.strip().lower().replace("-", "_")
    return (
        security_type in {"mutual_fund", "mutual fund", "fund"}
        or "mutual" in security_type
        or security_type.endswith("fund")
    )
