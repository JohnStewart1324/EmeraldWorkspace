from decimal import Decimal

from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session

from app.application.chase_pdf import parse_chase_pdf_text
from app.application.import_inbox_service import ImportInboxService
from app.domain.imports.entities import ImportStatus
from app.infrastructure.database import Base
from app.infrastructure.models import ImportFileModel, InvestmentTransactionModel
from app.infrastructure.repositories import SQLAlchemyCsvImportRepository

STATEMENT = """JPMorgan Chase Bank, N.A.
Account Number: 0000001234
January 1, 2026 through January 31, 2026
Beginning Balance $100.00
Ending Balance $80.00
*start*transactiondetail
01/10 Card Purchase Recreation.Gov -10.00 90.00
01/10 Card Purchase Recreation.Gov -10.00 80.00
*end*transactiondetail
"""


def test_identical_purchases_are_preserved_and_reimport_is_idempotent():
    parsed = parse_chase_pdf_text(STATEMENT, "statement.pdf")
    repeated = parse_chase_pdf_text(STATEMENT, "statement.pdf")
    ids = [transaction.provider_transaction_id for transaction in parsed.transactions]
    assert len(set(ids)) == 2
    assert ids == [transaction.provider_transaction_id for transaction in repeated.transactions]
    assert sum(transaction.amount for transaction in parsed.transactions) == Decimal("-20.00")
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine, autoflush=False) as session:
        repository = SQLAlchemyCsvImportRepository(session)
        repository.import_investment_data("chase_import", parsed)
        repository.commit()
        repository.import_investment_data("chase_import", repeated)
        repository.commit()
        assert session.scalar(select(func.count()).select_from(InvestmentTransactionModel)) == 2


def test_cleared_import_library_status_is_supported():
    assert ImportStatus("cleared") is ImportStatus.CLEARED


def test_failed_import_can_retry_unchanged_content(tmp_path, monkeypatch):
    from app.application import import_inbox_service

    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    (tmp_path / "chase.csv").write_text(
        "Posting Date,Description,Type,Amount,Balance,Account Number\n"
        "01/03/2026,Deposit,Credit,100.00,100.00,1234\n",
        encoding="utf-8",
    )
    original = import_inbox_service.parse_file_import

    def broken(*args, **kwargs):
        raise ValueError("Old parser failure")

    with Session(engine, autoflush=False) as session:
        service = ImportInboxService(session)
        monkeypatch.setattr(import_inbox_service, "parse_file_import", broken)
        assert service.scan(str(tmp_path)).files_processed == 0
        record_id = session.scalar(select(ImportFileModel.id))
        monkeypatch.setattr(import_inbox_service, "parse_file_import", original)
        assert service.scan(str(tmp_path)).files_processed == 0
        assert (
            service.scan(str(tmp_path), retry_failed=True, only_file_id=record_id).files_processed
            == 1
        )
        assert session.get(ImportFileModel, record_id).status == "imported"
        assert service.scan(str(tmp_path), retry_failed=True).files_processed == 0


def test_duplicate_files_discovered_in_same_scan_are_only_imported_once(tmp_path):
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    content = (
        "Posting Date,Description,Type,Amount,Balance,Account Number\n"
        "01/03/2026,Deposit,Credit,100.00,100.00,1234\n"
    )
    for name in ("first.csv", "second.csv"):
        (tmp_path / name).write_text(content, encoding="utf-8")
    with Session(engine, autoflush=False) as session:
        service = ImportInboxService(session)
        assert service.scan(str(tmp_path)).files_processed == 1
        assert set(session.scalars(select(ImportFileModel.status))) == {"imported", "duplicate"}
