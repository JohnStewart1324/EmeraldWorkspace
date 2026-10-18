from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.application.csv_import_service import CsvImportService
from app.domain.common import Money
from app.infrastructure.database import Base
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


def _repo(session):
    from app.infrastructure.repositories import SQLAlchemyCsvImportRepository

    return SQLAlchemyCsvImportRepository(session)
