"""Stored prices: each past close is downloaded once; quotes are renewed on a schedule."""

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.application.daily_gain_service import DailyGainService
from app.application.market_data_refresher import held_symbols, run_refresh_pass
from app.infrastructure.database import Base
from app.infrastructure.market_data.price_store import PriceStore
from app.infrastructure.market_data.yahoo_finance import MarketHistoryPoint, SecurityMarketSnapshot
from app.infrastructure.models import AccountModel, HoldingModel, SecurityModel

# Wednesday 2026-11-18, 11:00 a.m. Eastern (market open) and 6 p.m. Eastern (closed, settled).
DURING_MARKET = datetime(2026, 11, 18, 16, 0, tzinfo=UTC)
AFTER_CLOSE = datetime(2026, 11, 18, 23, 0, tzinfo=UTC)


@pytest.fixture
def engine():
    engine = create_engine("sqlite+pysqlite:///:memory:", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    yield engine
    engine.dispose()


class FakeProvider:
    def __init__(self):
        self.history_calls = []
        self.quote_calls = []

    def fetch_history(self, symbol, start, end):
        self.history_calls.append((symbol, start, end))
        day, points = start, []
        while day <= end:
            if day.weekday() < 5:
                points.append(MarketHistoryPoint(date=day, close=Decimal("100") + day.day))
            day += timedelta(days=1)
        return tuple(points)

    def fetch_security(self, symbol, range_="5d"):
        self.quote_calls.append(symbol)
        history = (
            MarketHistoryPoint(date=date(2026, 11, 17), close=Decimal("99")),
            MarketHistoryPoint(date=date(2026, 11, 18), close=Decimal("101")),
        )
        return SecurityMarketSnapshot(
            symbol=symbol, name=None, currency="USD", current_price=Decimal("101"),
            previous_close=Decimal("99"), change=Decimal("2"), change_percent=Decimal("2"),
            history=history, quote_date=date(2026, 11, 18),
        )


def test_past_closes_are_downloaded_once_and_then_read_from_the_database(engine):
    store, provider = PriceStore(engine), FakeProvider()
    first = store.history("VTI", date(2026, 10, 1), date(2026, 11, 17), provider.fetch_history, now=AFTER_CLOSE)
    again = store.history("VTI", date(2026, 10, 1), date(2026, 11, 17), provider.fetch_history, now=AFTER_CLOSE)
    narrower = store.history("VTI", date(2026, 11, 2), date(2026, 11, 13), provider.fetch_history, now=AFTER_CLOSE)

    assert len(provider.history_calls) == 1
    assert first == again
    assert narrower[0].date == date(2026, 11, 2) and narrower[-1].date == date(2026, 11, 13)


def test_a_new_day_only_downloads_the_recent_gap(engine):
    store, provider = PriceStore(engine), FakeProvider()
    store.history("VTI", date(2026, 10, 1), date(2026, 11, 17), provider.fetch_history, now=AFTER_CLOSE - timedelta(days=1))
    store.history("VTI", date(2026, 10, 1), date(2026, 11, 18), provider.fetch_history, now=AFTER_CLOSE)

    assert len(provider.history_calls) == 2
    _, start, end = provider.history_calls[1]
    assert start >= date(2026, 11, 10) and end == date(2026, 11, 18)


def test_todays_unsettled_close_does_not_count_as_stored(engine):
    store, provider = PriceStore(engine), FakeProvider()
    store.history("VTI", date(2026, 11, 2), date(2026, 11, 18), provider.fetch_history, now=DURING_MARKET)
    store.history("VTI", date(2026, 11, 2), date(2026, 11, 18), provider.fetch_history, now=DURING_MARKET)
    assert len(provider.history_calls) == 1  # yesterday is the latest settled day, already stored
    store.history("VTI", date(2026, 11, 2), date(2026, 11, 18), provider.fetch_history, now=AFTER_CLOSE)
    assert len(provider.history_calls) == 2  # after the close, today's final close is fetched


def _hold(engine, symbol, security_type="ETF", as_of=None, owner="oidc:a"):
    with Session(engine) as session:
        account = AccountModel(
            id=uuid4(), owner_id=owner, provider="csv", provider_account_id=str(uuid4()),
            name="Brokerage", account_type="brokerage", institution_name="Test", currency="USD",
        )
        security = SecurityModel(id=uuid4(), owner_id=owner, provider="csv", provider_security_id=str(uuid4()), symbol=symbol, name=symbol, security_type=security_type)
        session.add_all([account, security])
        session.flush()
        session.add(HoldingModel(
            id=uuid4(), owner_id=owner, account_id=account.id, security_id=security.id,
            quantity=Decimal("1"), market_value=Decimal("100"), cost_basis=Decimal("90"), price=Decimal("100"),
            as_of=as_of or datetime.now(UTC),
        ))
        session.commit()


def test_refresher_prices_every_held_symbol_once_whatever_the_number_of_users(engine):
    for owner in ("oidc:a", "oidc:b", "oidc:c"):
        _hold(engine, "VTI", owner=owner)
    _hold(engine, "FXAIX", security_type="Mutual Fund")
    _hold(engine, "SPAXX", security_type="Money Market")
    _hold(engine, "OLD", as_of=datetime.now(UTC) - timedelta(days=400))

    assert held_symbols(engine) == {"VTI": False, "FXAIX": True}

    store, provider = PriceStore(engine), FakeProvider()
    gains = DailyGainService(provider=provider)
    gains._price_store = store  # noqa: SLF001 - use the test database
    now = datetime.now(UTC)
    first = run_refresh_pass(engine, store, gains, now=now, history_provider=provider)
    second = run_refresh_pass(engine, store, gains, now=now, history_provider=provider)

    assert first["symbols"] == 2 and first["quotes"] == 2
    assert second["quotes"] == 0 and second["closes"] == 0  # nothing stale: no provider calls
    assert len(provider.history_calls) == 2
    assert set(store.quotes([("VTI", False), ("FXAIX", True)])) == {("VTI", False), ("FXAIX", True)}
