"""Security prices kept in the database, so pages read prices instead of fetching them.

Two kinds of data, both public and shared by every user:

* Daily closes. A past close never changes, so each one is downloaded once and
  then read from the database. ``market_history_coverage`` records which date
  range is complete for each symbol, so a request knows whether anything is
  missing without asking the provider.
* Latest quotes (current price, the session it belongs to, the prior close).
  The scheduled refresher keeps these current during market hours; a request
  only fetches one itself when a symbol is new or its quote has gone stale.

Only ticker symbols and date ranges ever go to the market-data provider.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.market_calendar import is_trading_day
from app.core.time import EASTERN
from app.infrastructure.market_data.yahoo_finance import MarketHistoryPoint
from app.infrastructure.models import MarketDailyCloseModel, MarketHistoryCoverageModel, MarketQuoteModel

# A session's close is treated as final this long after the 4 p.m. ET bell.
CLOSE_SETTLED_AFTER = time(16, 20)
# How old a stored quote may be before a request fetches a fresh one. The
# refresher renews quotes every few minutes while the market is open.
QUOTE_MAX_AGE_OPEN = timedelta(minutes=6)
QUOTE_MAX_AGE_CLOSED = timedelta(hours=1)
MARKET_OPEN = time(9, 30)
MARKET_CLOSE = time(16, 0)


@dataclass(frozen=True)
class StoredQuote:
    current_price: Decimal
    session: date
    prior_close: Decimal
    fetched_at: datetime


def last_settled_day(now: datetime | None = None) -> date:
    """The latest day whose close is final (today only after the close has settled)."""
    current = (now or datetime.now(UTC)).astimezone(EASTERN)
    today = current.date()
    if is_trading_day(today) and current.time() >= CLOSE_SETTLED_AFTER:
        return today
    return today - timedelta(days=1)


def market_is_open(now: datetime | None = None) -> bool:
    current = (now or datetime.now(UTC)).astimezone(EASTERN)
    return is_trading_day(current.date()) and MARKET_OPEN <= current.time() < MARKET_CLOSE


def quote_is_fresh(fetched_at: datetime, now: datetime | None = None) -> bool:
    current = now or datetime.now(UTC)
    if fetched_at.tzinfo is None:
        fetched_at = fetched_at.replace(tzinfo=UTC)
    max_age = QUOTE_MAX_AGE_OPEN if market_is_open(current) else QUOTE_MAX_AGE_CLOSED
    return current - fetched_at <= max_age


class PriceStore:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    # ---- daily closes -------------------------------------------------
    def history(
        self,
        symbol: str,
        start: date,
        end: date,
        fetch: Callable[[str, date, date], Sequence[MarketHistoryPoint]],
        *,
        now: datetime | None = None,
    ) -> tuple[MarketHistoryPoint, ...]:
        """Closes for [start, end], downloading only what the database lacks."""
        if end < start:
            return ()
        needed_through = min(end, last_settled_day(now))
        coverage = self._coverage(symbol)
        complete = (
            coverage is not None
            and coverage.first_day <= start
            and coverage.last_day >= needed_through
        )
        if not complete:
            if coverage is None:
                fetch_start, fetch_end = start, end
            elif start < coverage.first_day:
                fetch_start, fetch_end = start, max(end, coverage.last_day)
            else:
                # Extend forward from a few days before the stored range ends.
                fetch_start, fetch_end = coverage.last_day - timedelta(days=5), end
            points = fetch(symbol, fetch_start, fetch_end)
            self.save_closes(symbol, points)
            self._extend_coverage(
                symbol,
                fetch_start,
                min(fetch_end, last_settled_day(now)),
            )
        return self._closes(symbol, start, end)

    def save_closes(self, symbol: str, points: Iterable[MarketHistoryPoint]) -> None:
        rows = {point.date: point.close for point in points}
        if not rows:
            return
        with Session(self._engine) as session:
            existing = {
                row.day: row
                for row in session.scalars(
                    select(MarketDailyCloseModel).where(
                        MarketDailyCloseModel.symbol == symbol,
                        MarketDailyCloseModel.day.in_(list(rows)),
                    )
                )
            }
            for day, close in rows.items():
                if day in existing:
                    existing[day].close = close
                else:
                    session.add(MarketDailyCloseModel(symbol=symbol, day=day, close=close))
            _commit_ignoring_races(session)

    def _closes(self, symbol: str, start: date, end: date) -> tuple[MarketHistoryPoint, ...]:
        with Session(self._engine) as session:
            rows = session.execute(
                select(MarketDailyCloseModel.day, MarketDailyCloseModel.close)
                .where(
                    MarketDailyCloseModel.symbol == symbol,
                    MarketDailyCloseModel.day >= start,
                    MarketDailyCloseModel.day <= end,
                )
                .order_by(MarketDailyCloseModel.day)
            ).all()
        return tuple(MarketHistoryPoint(date=day, close=Decimal(str(close))) for day, close in rows)

    def _coverage(self, symbol: str) -> MarketHistoryCoverageModel | None:
        with Session(self._engine, expire_on_commit=False) as session:
            return session.get(MarketHistoryCoverageModel, symbol)

    def _extend_coverage(self, symbol: str, first: date, last: date) -> None:
        if last < first:
            return
        with Session(self._engine) as session:
            row = session.get(MarketHistoryCoverageModel, symbol)
            now = datetime.now(UTC)
            if row is None:
                session.add(MarketHistoryCoverageModel(symbol=symbol, first_day=first, last_day=last, refreshed_at=now))
            else:
                row.first_day = min(row.first_day, first)
                row.last_day = max(row.last_day, last)
                row.refreshed_at = now
            _commit_ignoring_races(session)

    def symbols_needing_closes(self, symbols: Iterable[str], now: datetime | None = None) -> list[str]:
        """Symbols whose stored closes stop before the latest settled day."""
        wanted = sorted(set(symbols))
        if not wanted:
            return []
        settled = last_settled_day(now)
        with Session(self._engine) as session:
            covered = {
                symbol
                for symbol, last in session.execute(
                    select(MarketHistoryCoverageModel.symbol, MarketHistoryCoverageModel.last_day).where(
                        MarketHistoryCoverageModel.symbol.in_(wanted)
                    )
                )
                if last >= settled
            }
        return [symbol for symbol in wanted if symbol not in covered]

    # ---- latest quotes ------------------------------------------------
    def quotes(self, keys: Iterable[tuple[str, bool]]) -> dict[tuple[str, bool], StoredQuote]:
        wanted = list(set(keys))
        if not wanted:
            return {}
        with Session(self._engine) as session:
            rows = session.scalars(
                select(MarketQuoteModel).where(MarketQuoteModel.symbol.in_([symbol for symbol, _ in wanted]))
            ).all()
        found = {}
        for row in rows:
            key = (row.symbol, row.daily_only)
            if key in wanted:
                found[key] = StoredQuote(
                    current_price=Decimal(str(row.current_price)),
                    session=row.session,
                    prior_close=Decimal(str(row.prior_close)),
                    fetched_at=row.fetched_at if row.fetched_at.tzinfo else row.fetched_at.replace(tzinfo=UTC),
                )
        return found

    def save_quote(
        self,
        symbol: str,
        daily_only: bool,
        current_price: Decimal,
        session_day: date,
        prior_close: Decimal,
    ) -> None:
        with Session(self._engine) as session:
            row = session.get(MarketQuoteModel, (symbol, daily_only))
            now = datetime.now(UTC)
            if row is None:
                session.add(MarketQuoteModel(
                    symbol=symbol, daily_only=daily_only, current_price=current_price,
                    session=session_day, prior_close=prior_close, fetched_at=now,
                ))
            else:
                row.current_price = current_price
                row.session = session_day
                row.prior_close = prior_close
                row.fetched_at = now
            _commit_ignoring_races(session)


_shared: PriceStore | None = None


def shared_price_store() -> PriceStore:
    """The store on the application database (created on first use)."""
    global _shared
    if _shared is None:
        from app.infrastructure.database import engine

        _shared = PriceStore(engine)
    return _shared


def _commit_ignoring_races(session: Session) -> None:
    """Another process may have stored the same row first; its copy is as good."""
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
