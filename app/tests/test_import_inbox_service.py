from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.application.imports.upload_import_service import UploadImportService
from app.core.authentication import LOCAL_OWNER_ID
from app.infrastructure.database import Base
from app.infrastructure.import_source_repository import SQLAlchemyImportSourceRepository
from app.infrastructure.storage.local_object_store import LocalObjectStore

OFX = """<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS>
<CURDEF>USD<BANKACCTFROM><BANKID>021000021<ACCTID>123456789<ACCTTYPE>CHECKING
<BANKTRANLIST><DTSTART>20260101000000<DTEND>20260131235959
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260103<TRNAMT>10.00<FITID>one<NAME>Deposit</STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>10.00<DTASOF>20260131235959</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>"""


def test_inbox_imports_once_and_marks_copied_content_duplicate(tmp_path: Path) -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine)
    first = tmp_path / "checking.ofx"
    first.write_text(OFX, encoding="utf-8")
    store = LocalObjectStore(tmp_path / "object_store")

    with session_factory() as session:
        service = UploadImportService(
            session=session,
            sources=SQLAlchemyImportSourceRepository(session),
            storage=store,
            owner_id=LOCAL_OWNER_ID,
        )
        first_summary = service.scan_local_directory(str(tmp_path))
        second_summary = service.scan_local_directory(str(tmp_path))
        (tmp_path / "checking-copy.qfx").write_text(OFX, encoding="utf-8")
        duplicate_summary = service.scan_local_directory(str(tmp_path))
        snapshot = service.list_library(directory_path=str(tmp_path))

    assert first_summary.files_processed == 1
    assert second_summary.files_processed == 0
    assert duplicate_summary.files_processed == 0
    assert {item.status.value for item in snapshot.items} == {"imported", "duplicate"}
