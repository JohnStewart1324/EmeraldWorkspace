from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.application.csv_import_service import CsvImportService
from app.application.ports import (
    InvestmentSyncResult,
    SyncedAccount,
    SyncedHolding,
    SyncedSecurity,
)
from app.domain.accounts.entities import is_investment_account
from app.infrastructure.database import Base
from app.infrastructure.models import HoldingModel
from app.infrastructure.repositories import (
    SQLAlchemyAccountRepository,
    SQLAlchemyInvestmentDataWriter,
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


def test_latest_snapshot_keeps_all_holdings_with_a_shared_snapshot_timestamp() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine)
    fidelity_csv = FIDELITY_FIXTURE.read_text(encoding="utf-8")

    with session_factory() as session:
        CsvImportService(repository=_repo(session)).import_files(
            [("fidelity_positions.csv", fidelity_csv)]
        )
        rows = session.query(HoldingModel).all()
        assert len(rows) >= 2
        snapshot_date = datetime(2026, 1, 6, tzinfo=UTC)
        for row in rows:
            row.as_of = snapshot_date
        session.commit()

        holdings = SQLAlchemyPortfolioReadRepository(session).list_holdings()
        assert len(holdings) == len(rows)


def test_plaid_cash_only_snapshot_preserves_prior_positions() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine)

    account = SyncedAccount(
        provider_account_id="brokerage",
        name="Brokerage",
        mask="7067",
        account_type="brokerage",
        institution_name="Fidelity",
        currency="USD",
        balance_current=Decimal("1100"),
    )
    position = SyncedSecurity(
        provider_security_id="security-1",
        symbol="ABC",
        name="ABC Inc.",
        security_type="mutual fund",
        currency="USD",
    )
    cash = SyncedSecurity(
        provider_security_id="security-cash",
        symbol="SPAXX",
        name="Fidelity Government Money Market",
        security_type="cash",
        currency="USD",
    )
    with session_factory() as session:
        writer = SQLAlchemyInvestmentDataWriter(session)
        account_ids = writer.upsert_accounts(
            "fidelity_access",
            InvestmentSyncResult(
                accounts=[account],
                securities=[position, cash],
                holdings=[],
                transactions=[],
                synced_at=datetime(2026, 1, 2, tzinfo=UTC),
            ),
            connection_id=None,
        )
        security_ids = writer.upsert_securities(
            "fidelity_access",
            InvestmentSyncResult(
                accounts=[],
                securities=[position, cash],
                holdings=[],
                transactions=[],
                synced_at=datetime(2026, 1, 2, tzinfo=UTC),
            ),
        )
        writer.insert_holdings(
            "fidelity_access",
            account_ids,
            security_ids,
            InvestmentSyncResult(
                accounts=[],
                securities=[],
                holdings=[SyncedHolding(
                    provider_account_id="brokerage",
                    provider_security_id="security-1",
                    quantity=Decimal("2"),
                    cost_basis=Decimal("900"),
                    market_value=Decimal("1000"),
                    price=Decimal("500"),
                    as_of=datetime(2026, 1, 1, tzinfo=UTC),
                )],
                transactions=[],
                synced_at=datetime(2026, 1, 1, tzinfo=UTC),
            ),
        )

        writer.insert_holdings(
            "fidelity_access",
            account_ids,
            security_ids,
            InvestmentSyncResult(
                accounts=[],
                securities=[],
                holdings=[SyncedHolding(
                    provider_account_id="brokerage",
                    provider_security_id="security-cash",
                    quantity=Decimal("100"),
                    cost_basis=Decimal("100"),
                    market_value=Decimal("100"),
                    price=Decimal("1"),
                    as_of=datetime(2026, 1, 2, tzinfo=UTC),
                )],
                transactions=[],
                synced_at=datetime(2026, 1, 2, tzinfo=UTC),
            ),
        )

        latest = SQLAlchemyPortfolioReadRepository(session).list_holdings()
        assert {holding.security.symbol for holding in latest} == {"ABC", "SPAXX"}


def _repo(session):
    from app.infrastructure.repositories import SQLAlchemyCsvImportRepository

    return SQLAlchemyCsvImportRepository(session)
