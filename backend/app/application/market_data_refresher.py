"""Keeps stored prices current on a schedule, so page loads never wait on the provider.

Every server process runs this loop, but a database advisory lock lets only one
of them work at a time (across processes and machines). Each pass:

* gathers every symbol anyone currently holds (one list, however many users),
* renews quotes that have gone stale (every few minutes while the market is
  open, hourly otherwise),
* after the close has settled, stores the day's closing prices.

Provider requests therefore grow with the number of distinct symbols, not users.
"""

from __future__ import annotations

import logging
import threading
import time
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.application.daily_gain_service import DailyGainService
from app.infrastructure.market_data.price_store import PriceStore, last_settled_day, quote_is_fresh, shared_price_store
from app.infrastructure.market_data.yahoo_finance import (
    YahooFinanceProvider,
    is_market_data_symbol,
    normalize_market_symbol,
)
from app.infrastructure.models import HoldingModel, SecurityModel

logger = logging.getLogger(__name__)

PASS_INTERVAL_SECONDS = 60
REFRESH_LOCK_ID = 727_010_032
# Only holdings seen recently are refreshed; old snapshots are history.
HELD_WITHIN = timedelta(days=45)
CLOSES_BACKFILL = timedelta(days=10)
_CASH_SYMBOLS = frozenset({"SPAXX", "FDRXX", "FCASH", "CORE", "CASH", "VMFXX", "SPRXX", "VMMXX", "FZDXX"})


def _is_fund(security_type: str) -> bool:
    kind = (security_type or "").strip().lower().replace("-", "_")
    return kind in {"mutual_fund", "mutual fund", "fund"} or "mutual" in kind or kind.endswith("fund")


def held_symbols(engine: Engine, now: datetime | None = None) -> dict[str, bool]:
    """Every market symbol any user currently holds, mapped to "priced daily only"."""
    since = (now or datetime.now(UTC)) - HELD_WITHIN
    with Session(engine) as session:
        rows = session.execute(
            select(SecurityModel.symbol, SecurityModel.security_type)
            .join(HoldingModel, HoldingModel.security_id == SecurityModel.id)
            .where(HoldingModel.as_of >= since)
            .distinct()
        ).all()
    symbols: dict[str, bool] = {}
    for raw_symbol, security_type in rows:
        symbol = normalize_market_symbol(raw_symbol or "")
        kind = (security_type or "").strip().lower().replace("-", "_")
        if not symbol or symbol in _CASH_SYMBOLS or kind in {"cash", "money_market"}:
            continue
        if not is_market_data_symbol(symbol):
            continue
        symbols[symbol] = symbols.get(symbol, False) or _is_fund(security_type)
    return symbols


def run_refresh_pass(
    engine: Engine,
    store: PriceStore,
    gains: DailyGainService,
    now: datetime | None = None,
    history_provider=None,
) -> dict[str, int]:
    """One pass: renew stale quotes and store any missing settled closes."""
    current = now or datetime.now(UTC)
    symbols = held_symbols(engine, current)
    if not symbols:
        return {"symbols": 0, "quotes": 0, "closes": 0}

    stored = store.quotes(symbols.items())
    stale = {
        symbol: daily_only
        for symbol, daily_only in symbols.items()
        if (symbol, daily_only) not in stored or not quote_is_fresh(stored[(symbol, daily_only)].fetched_at, current)
    }
    quotes = gains.refresh_quotes(stale) if stale else 0

    closes = 0
    settled = last_settled_day(current)
    provider = history_provider or YahooFinanceProvider()
    try:
        for symbol in store.symbols_needing_closes(symbols, current):
            try:
                store.history(symbol, settled - CLOSES_BACKFILL, settled, provider.fetch_history, now=current)
                closes += 1
            except Exception:  # noqa: BLE001 - one symbol must not stop the pass
                logger.warning("Closes could not be refreshed for %s", symbol, exc_info=True)
    finally:
        if history_provider is None:
            provider.close()
    return {"symbols": len(symbols), "quotes": quotes, "closes": closes}


class MarketDataRefresher:
    def __init__(self, engine: Engine, interval_seconds: float = PASS_INTERVAL_SECONDS) -> None:
        self._engine = engine
        self._interval = interval_seconds
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._last_status_log = 0.0

    def start(self) -> None:
        if self._thread is not None:
            return
        self._thread = threading.Thread(target=self._loop, name="market-data-refresher", daemon=True)
        self._thread.start()
        logger.info("Market data refresher started (pass every %ss)", self._interval)

    def stop(self) -> None:
        self._stop.set()

    def _loop(self) -> None:
        # Let the server finish starting before the first pass.
        while not self._stop.wait(self._interval):
            try:
                self._pass_with_lock()
            except Exception:  # noqa: BLE001 - keep the loop alive
                logger.warning("Market data refresh pass failed", exc_info=True)

    def _pass_with_lock(self) -> None:
        with self._engine.connect() as connection:
            got_lock = connection.execute(text("SELECT pg_try_advisory_lock(:id)"), {"id": REFRESH_LOCK_ID}).scalar()
            if not got_lock:
                return
            try:
                result = run_refresh_pass(self._engine, shared_price_store(), DailyGainService())
                # Log work as it happens, plus an hourly status line so a
                # healthy but idle refresher is still visible in the logs.
                hourly = time.monotonic() - self._last_status_log >= 3600
                if result["quotes"] or result["closes"] or hourly:
                    logger.info("Market data refresh: %s", result)
                    self._last_status_log = time.monotonic()
            finally:
                connection.execute(text("SELECT pg_advisory_unlock(:id)"), {"id": REFRESH_LOCK_ID})
                connection.commit()
