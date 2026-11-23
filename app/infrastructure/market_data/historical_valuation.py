from __future__ import annotations

import logging
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Protocol

import httpx
from sqlalchemy.exc import SQLAlchemyError

from app.core.ttl_cache import SingleFlightCache
from app.infrastructure.market_data.price_store import shared_price_store
from app.infrastructure.market_data.yahoo_finance import (
    MarketDataUnavailableError,
    MarketHistoryPoint,
    YahooFinanceProvider,
    is_market_data_symbol,
    normalize_market_symbol,
)

logger = logging.getLogger(__name__)
HISTORICAL_LOOKBACK_DAYS = 365 * 5

_HISTORY_ERRORS = (MarketDataUnavailableError, httpx.HTTPError, OSError, ValueError)
_SHARED_HISTORY_CACHE: SingleFlightCache = SingleFlightCache(15 * 60, on_error=_HISTORY_ERRORS)


class HistoricalPosition(Protocol):
    symbol: str
    security_type: str
    quantity: Decimal
    market_value: Decimal


class HistoricalTransaction(Protocol):
    security: HistoricalPosition | None
    trade_date: date
    quantity: Decimal | None
    amount: Decimal


class BrokerageHistoryReconstructor:
    """Reconstruct an approximate daily value curve from current holdings.

    Plaid supplies current holdings and a bounded investment transaction
    history, but not a daily portfolio-value series. This reconstructs prior
    positions backwards from the latest holding snapshot and values them with
    daily Yahoo closing prices across the full five-year range exposed by the
    performance chart. It intentionally returns no estimate for a
    security that cannot be priced, rather than silently inventing one.
    """

    def __init__(self, provider: YahooFinanceProvider | None = None) -> None:
        self._provider = provider or YahooFinanceProvider()
        # Past closing prices do not change: share them between requests and
        # users for a while instead of downloading them on every dashboard load.
        self._history_cache = _SHARED_HISTORY_CACHE if provider is None else None
        # Closes are stored in the database: each one is downloaded only once.
        self._price_store = shared_price_store() if provider is None else None

    def _history(self, symbol: str, start: date, end: date):
        fetch = lambda: self._provider.fetch_history(symbol, start, end)  # noqa: E731
        if self._history_cache is None:
            try:
                return fetch()
            except _HISTORY_ERRORS:
                return None
        if self._price_store is not None:
            store = self._price_store
            live = fetch

            def fetch():
                try:
                    return store.history(
                        symbol, start, end, lambda s, a, b: self._provider.fetch_history(s, a, b)
                    )
                except SQLAlchemyError:
                    # Stored closes are a speed-up; fetch live if the store fails.
                    logger.warning("Stored closes could not be used for %s", symbol, exc_info=True)
                    return live()
        return self._history_cache.get_or_fetch((symbol, start, end), fetch)

    def reconstruct(
        self,
        holdings: list[HistoricalPosition],
        transactions: list[HistoricalTransaction],
        as_of: date,
    ) -> list[tuple[date, Decimal]]:
        if not holdings:
            return []

        # Only reconstruct from the first real transaction onward. Earlier
        # values would be fabricated because the account's actual starting
        # position is unknown.
        # A holdings snapshot is the valuation boundary. Ignore activity that
        # is dated after it (clock skew or a delayed Plaid activity response),
        # otherwise one future transaction can make the entire history range
        # invalid and leave the chart with only a single snapshot.
        usable_transactions = [
            transaction for transaction in transactions if transaction.trade_date <= as_of
        ]
        if not usable_transactions:
            return []
        transaction_dates = [transaction.trade_date for transaction in usable_transactions]
        start_date = min(transaction_dates)

        transactions_by_symbol: dict[str, list[HistoricalTransaction]] = defaultdict(list)
        cash_transactions: list[HistoricalTransaction] = []
        for transaction in usable_transactions:
            security = transaction.security
            if security is None:
                cash_transactions.append(transaction)
                continue
            symbol = normalize_market_symbol(security.symbol)
            if symbol:
                transactions_by_symbol[symbol].append(transaction)

        price_history: dict[str, dict[date, Decimal]] = {}
        for holding in holdings:
            symbol = normalize_market_symbol(holding.symbol)
            if not symbol or not is_market_data_symbol(symbol) or symbol in price_history:
                continue
            points = self._history(symbol, start_date, as_of)
            if points is None:
                continue
            price_history[symbol] = {point.date: point.close for point in points}

        if not price_history and not any(_is_cash_holding(holding) for holding in holdings):
            return []

        quantities = {
            normalize_market_symbol(holding.symbol): holding.quantity
            for holding in holdings
            if normalize_market_symbol(holding.symbol)
        }
        transactions_by_symbol = {
            symbol: sorted(items, key=lambda item: item.trade_date)
            for symbol, items in transactions_by_symbol.items()
        }
        cash_balance = sum(
            (holding.market_value for holding in holdings if _is_cash_holding(holding)),
            Decimal("0"),
        )
        cash_transactions.sort(key=lambda item: item.trade_date)

        points: list[tuple[date, Decimal]] = []
        day = start_date
        while day <= as_of:
            total = Decimal("0")
            priced_positions = 0
            for holding in holdings:
                symbol = normalize_market_symbol(holding.symbol)
                if _is_cash_holding(holding):
                    continue
                prices = price_history.get(symbol)
                if not prices:
                    continue
                price = _price_on_or_before(prices, day)
                if price is None:
                    continue
                quantity = _historical_quantity(
                    quantities.get(symbol, Decimal("0")),
                    transactions_by_symbol.get(symbol, []),
                    day,
                )
                total += quantity * price
                priced_positions += 1

            if cash_balance:
                total += _historical_cash_balance(cash_balance, cash_transactions, day)
                priced_positions += 1
            if priced_positions:
                points.append((day, total))
            day += timedelta(days=1)

        if points:
            # Preserve the institution's current snapshot exactly.  Yahoo
            # closes can differ from an institution's intraday valuation.
            points[-1] = (
                as_of,
                sum((holding.market_value for holding in holdings), Decimal("0")),
            )
        return points


def _historical_quantity(
    current_quantity: Decimal,
    transactions: list[HistoricalTransaction],
    day: date,
) -> Decimal:
    # Plaid quantities are positive for buys and negative for sells.  Reverse
    # all trades after the requested day from the current position.
    later_quantity = sum(
        (transaction.quantity or Decimal("0") for transaction in transactions if transaction.trade_date > day),
        Decimal("0"),
    )
    return current_quantity - later_quantity


def _historical_cash_balance(
    current_balance: Decimal,
    transactions: list[HistoricalTransaction],
    day: date,
) -> Decimal:
    # Plaid amounts are positive when cash is debited and negative when it is
    # credited, so reverse later cash movements from the current balance.
    later_amount = sum(
        (transaction.amount for transaction in transactions if transaction.trade_date > day),
        Decimal("0"),
    )
    return current_balance + later_amount


def _price_on_or_before(prices: dict[date, Decimal], day: date) -> Decimal | None:
    eligible = [price_date for price_date in prices if price_date <= day]
    if not eligible:
        return None
    return prices[max(eligible)]


def _is_cash_holding(holding: HistoricalPosition) -> bool:
    return normalize_market_symbol(holding.symbol) in {
        "SPAXX", "FDRXX", "FCASH", "CORE", "CASH", "VMFXX", "SPRXX", "VMMXX", "FZDXX"
    } or holding.security_type.strip().lower().replace("-", "_") in {
        "cash",
        "money_market",
    }
