import importlib.util
from pathlib import Path
from uuid import uuid4

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.domain.accounts.entities import is_investment_account, normalize_account_type
from app.interfaces.schemas import MoneyResponse, PerformancePointResponse, _reconcile_latest_performance
from app.domain.common import Money


@pytest.mark.parametrize(
    ("raw", "expected"),
    [("credit card", "credit_card"), ("Money Market", "money_market"), ("roth-ira", "roth_ira"),
     ("  brokerage ", "brokerage"), ("credit_card", "credit_card")],
)
def test_normalize_account_type(raw: str, expected: str) -> None:
    assert normalize_account_type(raw) == expected


def test_cash_and_credit_types_are_not_investments_regardless_of_spacing() -> None:
    for account_type in ("credit card", "Credit-Card", "money market", "checking", "line of credit"):
        assert not is_investment_account(account_type)
    for account_type in ("brokerage", "roth_ira", "401k", "cash management"):
        assert is_investment_account(account_type)


def test_migration_normalizes_stored_account_types_only() -> None:
    path = Path(__file__).resolve().parents[2] / "alembic" / "versions" / "20261114_0024_normalize_account_types.py"
    spec = importlib.util.spec_from_file_location("migration_0024", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)

    engine = sa.create_engine("sqlite+pysqlite:///:memory:")
    metadata = sa.MetaData()
    accounts = sa.Table(
        "accounts", metadata,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("account_type", sa.String(80)),
        sa.Column("name", sa.String(80)),
    )
    metadata.create_all(engine)
    rows = {uuid4(): ("credit card", "Card"), uuid4(): ("brokerage", "Brokerage"), uuid4(): ("Money Market", "MM")}
    with engine.begin() as connection:
        connection.execute(accounts.insert(), [
            {"id": key, "account_type": value[0], "name": value[1]} for key, value in rows.items()
        ])
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
        stored = {row.id: (row.account_type, row.name) for row in connection.execute(sa.select(accounts))}

    assert sorted(value[0] for value in stored.values()) == ["brokerage", "credit_card", "money_market"]
    assert {value[1] for value in stored.values()} == {"Card", "Brokerage", "MM"}


def _point(day: str, investments: str | None, checking: str | None) -> PerformancePointResponse:
    def money(amount):
        return MoneyResponse(amount=float(amount), currency="USD") if amount is not None else None
    total = sum(float(value) for value in (investments, checking) if value is not None)
    return PerformancePointResponse(
        date=day, value=MoneyResponse(amount=total, currency="USD"),
        investments=money(investments), checking=money(checking),
    )


def test_latest_chart_point_uses_the_live_card_valuation() -> None:
    points = [_point("2026-11-12", "33000.00", "7815.62"), _point("2026-11-13", "32876.87", "7815.62")]

    reconciled = _reconcile_latest_performance(points, Money.usd("32266.98"))

    assert reconciled[0].investments.amount == 33000.00
    assert reconciled[-1].investments.amount == 32266.98
    assert reconciled[-1].checking.amount == 7815.62
    assert reconciled[-1].value.amount == 40082.60


def test_checking_only_chart_is_not_changed() -> None:
    points = [_point("2026-11-13", None, "7815.62")]
    assert _reconcile_latest_performance(points, Money.usd("100"))[-1].value.amount == 7815.62
