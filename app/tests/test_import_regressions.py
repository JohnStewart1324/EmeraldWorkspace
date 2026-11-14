from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import Session

from app.application.csv_import_service import CsvImportService
from app.infrastructure.database import Base
from app.infrastructure.models import (
    AccountModel,
    CheckingStatementModel,
    InvestmentTransactionModel,
)
from app.infrastructure.repositories import SQLAlchemyCsvImportRepository


def test_importing_another_chase_account_preserves_existing_history() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        service = CsvImportService(SQLAlchemyCsvImportRepository(session))
        for account_id in ("0000007580", "0000001234"):
            content = (
                "Posting Date,Description,Type,Amount,Balance,Account Number\n"
                f"01/03/2026,Payroll Deposit,Credit,100.00,100.00,{account_id}\n"
            )
            service.import_files([(f"chase_{account_id}.csv", content)])
        assert session.scalar(select(func.count()).select_from(AccountModel)) == 2
        assert session.scalar(select(func.count()).select_from(InvestmentTransactionModel)) == 2


def test_clearing_imports_removes_statement_rows_with_foreign_keys_enabled() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    with Session(engine) as session:
        account = AccountModel(
            provider="chase_import",
            provider_account_id="test",
            name="Checking",
            mask="1234",
            account_type="checking",
            institution_name="Chase",
            currency="USD",
        )
        session.add(account)
        session.flush()
        from datetime import date

        session.add(
            CheckingStatementModel(
                account_id=account.id,
                provider="chase_import",
                source_file_name="statement.pdf",
                period_start=date(2026, 8, 21),
                period_end=date(2026, 9, 21),
                beginning_balance=100,
                ending_balance=150,
                transaction_count=1,
                transaction_net=50,
            )
        )
        session.commit()
        SQLAlchemyCsvImportRepository(session).clear_imported_data()
        assert session.scalar(select(func.count()).select_from(CheckingStatementModel)) == 0
        assert session.scalar(select(func.count()).select_from(AccountModel)) == 0
