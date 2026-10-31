from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.application.csv_import_service import CsvImportService
from app.domain.accounts.entities import is_investment_account
from app.infrastructure.database import Base
from app.infrastructure.repositories import (
    SQLAlchemyAccountRepository,
    SQLAlchemyPortfolioReadRepository,
)

FIDELITY_FIXTURE = (
    Path(__file__).resolve().parents[1] / "fixtures" / "fidelity_positions_example.csv"
)
CHASE_CSV = """Posting Date,Description,Type,Amount,Balance,Check or Slip #,Account Number
01/03/2026,Payroll Deposit,Credit,2500.00,3200.15,,0000007580
01/05/2026,Coffee Shop,Debit,-6.75,3193.40,,0000007580
01/06/2026,Rent Payment,Debit,-1450.00,1743.40,1021,0000007580
"""


def test_latest_snapshot_lists_chase_and_fidelity_accounts() -> None:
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

        accounts = SQLAlchemyAccountRepository(session).list_accounts_in_latest_snapshot()
        providers = {(account.provider, account.account_type) for account in accounts}
        assert ("fidelity_csv", "brokerage") in providers
        assert ("chase_import", "checking") in providers

        holdings = SQLAlchemyPortfolioReadRepository(session).list_holdings()
        symbols = {holding.security.symbol for holding in holdings}
        assert "CASH" not in symbols

        checking_account = next(
            account for account in accounts if account.account_type == "checking"
        )
        checking_holdings = SQLAlchemyPortfolioReadRepository(session).list_holdings(
            account_id=checking_account.id
        )
        checking_symbols = {holding.security.symbol for holding in checking_holdings}
        assert "CASH" in checking_symbols


def test_cash_account_types_are_not_investment_accounts() -> None:
    assert is_investment_account("brokerage")
    assert not is_investment_account("checking")
    assert not is_investment_account("savings")
    assert not is_investment_account("credit")


def _repo(session):
    from app.infrastructure.repositories import SQLAlchemyCsvImportRepository

    return SQLAlchemyCsvImportRepository(session)
