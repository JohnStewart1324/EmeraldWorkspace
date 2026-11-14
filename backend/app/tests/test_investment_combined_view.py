from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.application.csv_import_service import CsvImportService
from app.core.market_calendar import is_trading_day, previous_trading_day
from app.core.time import eastern_date
from app.domain.common import Money
from app.infrastructure.database import Base
from app.infrastructure.models import InvestmentTransactionModel
from app.infrastructure.repositories import SQLAlchemyPortfolioReadRepository

FIDELITY_FIXTURE = (
    Path(__file__).resolve().parents[1] / "fixtures" / "fidelity_positions_example.csv"
)
CHASE_CSV = """Posting Date,Description,Type,Amount,Balance,Check or Slip #,Account Number
01/03/2026,Payroll Deposit,Credit,2500.00,3200.15,,0000007580
"""


def test_combined_investment_view_excludes_checking() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine)
    fidelity_csv = FIDELITY_FIXTURE.read_text(encoding="utf-8")

    with session_factory() as session:
        service = CsvImportService(repository=_repo(session))
        service.import_files(
            [
                ("fidelity_positions.csv", fidelity_csv),
                ("chase_checking.csv", CHASE_CSV),
            ]
        )

        repository = SQLAlchemyPortfolioReadRepository(session)
        combined = repository.get_snapshot(account_id=None)
        symbols = {holding.security.symbol for holding in combined.holdings}
        assert "CASH" not in symbols

        performance = repository._performance_points(account_id=None)
        assert performance
        assert all(point.value.amount > 0 for point in performance)


def test_holdings_without_investment_activity_still_build_history(monkeypatch) -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine)
    fidelity_csv = FIDELITY_FIXTURE.read_text(encoding="utf-8")

    class HistoryProvider:
        def fetch_history(self, symbol, start_date, end_date):
            from types import SimpleNamespace

            return tuple(
                SimpleNamespace(date=day, close=Decimal("100"))
                for day in _dates(start_date, end_date)
            )

    monkeypatch.setattr(
        "app.infrastructure.market_data.historical_valuation.YahooFinanceProvider",
        lambda: HistoryProvider(),
    )
    with session_factory() as session:
        service = CsvImportService(repository=_repo(session))
        service.import_files([("fidelity_positions.csv", fidelity_csv)])
        repository = SQLAlchemyPortfolioReadRepository(session)
        account_id = repository.list_holdings()[0].account_id
        session.query(InvestmentTransactionModel).delete()
        session.commit()

        performance = repository._performance_points(account_id=account_id)
        assert len(performance) == 1
        # A snapshot represents the latest trading session (Friday's close on a weekend).
        today = eastern_date()
        expected = today if is_trading_day(today) else previous_trading_day(today)
        assert performance[0].date == expected


def _repo(session):
    from app.infrastructure.repositories import SQLAlchemyCsvImportRepository

    return SQLAlchemyCsvImportRepository(session)


def _dates(start, end):
    from datetime import timedelta

    day = start
    while day <= end:
        yield day
        day += timedelta(days=1)


def test_weekend_snapshot_reconciles_the_preceding_trading_session() -> None:
    from app.infrastructure.models import HoldingModel

    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine)
    with session_factory() as session:
        CsvImportService(repository=_repo(session)).import_files(
            [("fidelity_positions.csv", FIDELITY_FIXTURE.read_text(encoding="utf-8"))]
        )
        session.query(InvestmentTransactionModel).delete()
        friday = datetime(2026, 11, 13, 21, 0, tzinfo=UTC)
        saturday = datetime(2026, 11, 14, 18, 0, tzinfo=UTC)
        rows = session.query(HoldingModel).all()
        # An older Friday snapshot valued differently, then Saturday's sync.
        for row in rows:
            session.add(HoldingModel(**{
                column.name: getattr(row, column.name)
                for column in HoldingModel.__table__.columns
                if column.name not in {"id", "as_of", "market_value"}
            }, as_of=friday, market_value=row.market_value * 2))
            row.as_of = saturday
        session.commit()

        repository = SQLAlchemyPortfolioReadRepository(session)
        account_id = repository.list_holdings()[0].account_id
        current = sum(holding.market_value.amount for holding in repository.list_holdings(account_id=account_id))
        performance = repository._performance_points(account_id=account_id)

        assert performance[-1].date.isoformat() == "2026-11-13"
        assert performance[-1].investments.amount == Money(current).rounded().amount
        assert all(point.date.isoformat() != "2026-11-14" for point in performance)
