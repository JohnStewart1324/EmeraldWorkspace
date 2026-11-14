from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import httpx

from app.core.time import EASTERN

YAHOO_CHART_URL = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
VALID_RANGES = frozenset({"5d", "1mo", "3mo", "6mo", "1y", "2y", "5y", "max"})
DEFAULT_RANGE = "6mo"
DAILY_QUOTE_RANGE = "5d"
INTRADAY_QUOTE_RANGE = "1d"
INTRADAY_QUOTE_INTERVAL = "1m"
_CASH_SYMBOLS = frozenset({
    "SPAXX", "FDRXX", "FCASH", "CORE", "CASH", "VMFXX", "SPRXX", "VMMXX", "FZDXX"
})


@dataclass(frozen=True)
class MarketHistoryPoint:
    date: date
    close: Decimal


@dataclass(frozen=True)
class SecurityMarketSnapshot:
    symbol: str
    name: str | None
    currency: str
    current_price: Decimal
    previous_close: Decimal
    change: Decimal
    change_percent: Decimal
    history: tuple[MarketHistoryPoint, ...]
    quote_date: date | None = None


class MarketDataUnavailableError(ValueError):
    pass


# Tickers, share classes (BRK.B), indexes (^GSPC), FX/crypto (EURUSD=X,
# BTC-USD). Anything else is rejected before it is placed in a Yahoo URL path.
_SYMBOL_PATTERN = re.compile(r"[A-Z0-9^][A-Z0-9.=^-]{0,23}")


def normalize_market_symbol(symbol: str) -> str:
    return symbol.rstrip("*").strip().upper()


def is_market_data_symbol(symbol: str) -> bool:
    normalized = normalize_market_symbol(symbol)
    return normalized not in _CASH_SYMBOLS and bool(_SYMBOL_PATTERN.fullmatch(normalized))


class YahooFinanceProvider:
    def __init__(self, client: httpx.Client | None = None) -> None:
        self._client = client
        self._owns_client = client is None

    def fetch_security(self, symbol: str, range_: str = DEFAULT_RANGE) -> SecurityMarketSnapshot:
        normalized = normalize_market_symbol(symbol)
        if not normalized:
            raise MarketDataUnavailableError("Symbol is required.")
        if not is_market_data_symbol(normalized):
            raise MarketDataUnavailableError(
                f"Market data is not available for cash or money market symbols like {normalized}."
            )
        if range_ not in VALID_RANGES:
            raise MarketDataUnavailableError(f"Unsupported range: {range_}")

        response = self._get_client().get(
            YAHOO_CHART_URL.format(symbol=normalized),
            params={"interval": "1d", "range": range_},
        )
        response.raise_for_status()
        return _parse_chart_response(normalized, response.json())

    def fetch_intraday_security(self, symbol: str) -> SecurityMarketSnapshot:
        """Return the latest available intraday quote and prior close.

        Yahoo provides intraday bars for exchange-traded securities. Mutual
        funds commonly have no intraday bars, so callers should fall back to
        ``fetch_security`` for their once-daily NAV.
        """
        normalized = normalize_market_symbol(symbol)
        if not normalized:
            raise MarketDataUnavailableError("Symbol is required.")
        if not is_market_data_symbol(normalized):
            raise MarketDataUnavailableError(
                f"Market data is not available for cash or money market symbols like {normalized}."
            )

        response = self._get_client().get(
            YAHOO_CHART_URL.format(symbol=normalized),
            params={"interval": INTRADAY_QUOTE_INTERVAL, "range": INTRADAY_QUOTE_RANGE},
        )
        response.raise_for_status()
        return _parse_chart_response(normalized, response.json(), intraday=True)

    def fetch_history(
        self, symbol: str, start_date: date, end_date: date
    ) -> tuple[MarketHistoryPoint, ...]:
        """Fetch daily closing prices for a bounded date range.

        Yahoo's chart endpoint uses an exclusive ``period2``.  Keeping this
        separate from the quote method lets historical reconstruction request
        exactly the period covered by the user's imported transactions.
        """
        normalized = normalize_market_symbol(symbol)
        if not normalized or not is_market_data_symbol(normalized):
            raise MarketDataUnavailableError(f"No historical market data for {symbol}.")
        if end_date < start_date:
            return ()

        response = self._get_client().get(
            YAHOO_CHART_URL.format(symbol=normalized),
            params={
                "interval": "1d",
                "period1": int(datetime.combine(start_date, datetime.min.time(), tzinfo=UTC).timestamp()),
                "period2": int(
                    datetime.combine(
                        end_date + timedelta(days=1), datetime.min.time(), tzinfo=UTC
                    ).timestamp()
                ),
                "events": "div,splits",
            },
        )
        response.raise_for_status()
        snapshot = _parse_chart_response(normalized, response.json())
        return tuple(point for point in snapshot.history if start_date <= point.date <= end_date)

    def close(self) -> None:
        if self._owns_client and self._client is not None:
            self._client.close()

    def _get_client(self) -> httpx.Client:
        if self._client is None:
            self._client = httpx.Client(
                timeout=15.0,
                headers={"User-Agent": "Midas/0.2"},
            )
        return self._client


def _parse_chart_response(
    symbol: str, payload: dict, *, intraday: bool = False
) -> SecurityMarketSnapshot:
    chart = payload.get("chart") or {}
    results = chart.get("result") or []
    if not results:
        error = (chart.get("error") or {}).get("description")
        raise MarketDataUnavailableError(error or f"No market data found for {symbol}.")

    result = results[0]
    meta = result.get("meta") or {}
    timestamps = result.get("timestamp") or []
    quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
    closes = quote.get("close") or []

    history: list[MarketHistoryPoint] = []
    for timestamp, close in zip(timestamps, closes, strict=False):
        if close is None:
            continue
        history.append(
            MarketHistoryPoint(
                # Bars belong to US trading sessions; date them in market time
                # so a late NAV timestamp cannot roll into the next UTC day.
                date=datetime.fromtimestamp(timestamp, tz=EASTERN).date(),
                close=Decimal(str(close)),
            )
        )

    if not history:
        raise MarketDataUnavailableError(f"No price history found for {symbol}.")

    current_price, previous_close = _resolve_prices(meta, history, intraday=intraday)
    change = current_price - previous_close
    change_percent = Decimal("0")
    if previous_close:
        change_percent = (change / previous_close) * Decimal("100")
    quote_date = None
    if meta.get("regularMarketTime") is not None:
        try:
            quote_date = datetime.fromtimestamp(int(meta["regularMarketTime"]), tz=EASTERN).date()
        except (TypeError, ValueError, OSError):
            quote_date = None
    if quote_date is None and intraday and timestamps:
        quote_date = datetime.fromtimestamp(timestamps[-1], tz=EASTERN).date()

    return SecurityMarketSnapshot(
        symbol=meta.get("symbol") or symbol,
        name=meta.get("longName") or meta.get("shortName"),
        currency=meta.get("currency") or "USD",
        current_price=current_price,
        previous_close=previous_close,
        change=change,
        change_percent=change_percent,
        history=tuple(history),
        quote_date=quote_date,
    )


def _decimal(value: object | None, fallback: Decimal) -> Decimal:
    if value is None:
        return fallback
    return Decimal(str(value))


def _resolve_prices(
    meta: dict, history: list[MarketHistoryPoint], *, intraday: bool = False
) -> tuple[Decimal, Decimal]:
    latest_close = history[-1].close
    if intraday:
        previous_close = _decimal(meta.get("previousClose"), latest_close)
        return latest_close, previous_close

    current_price = _decimal(meta.get("regularMarketPrice"), latest_close)

    if meta.get("previousClose") is not None:
        previous_close = _decimal(meta.get("previousClose"), latest_close)
        # Yahoo can return the latest close for previousClose when the market
        # is closed or the quote is delayed. When it matches both the current
        # price and the latest chart close, use the prior chart session.
        # Yahoo sometimes serializes the same close through different numeric
        # paths, leaving tiny floating-point differences. Compare at the
        # displayed currency precision so that a duplicated close is still
        # recognized as stale quote metadata.
        cents = Decimal("0.01")
        if (
            len(history) >= 2
            and previous_close.quantize(cents) == current_price.quantize(cents)
            and latest_close.quantize(cents) == current_price.quantize(cents)
        ):
            return current_price, history[-2].close
        return current_price, previous_close

    if len(history) >= 2 and current_price.quantize(Decimal("0.01")) != latest_close.quantize(
        Decimal("0.01")
    ):
        return current_price, latest_close

    if len(history) >= 2:
        return history[-1].close, history[-2].close

    return current_price, current_price
