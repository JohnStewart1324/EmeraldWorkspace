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


def test_upload_persists_source_bytes_for_retry(tmp_path: Path) -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine)
    store = LocalObjectStore(tmp_path / "object_store")

    with session_factory() as session:
        service = UploadImportService(
            session=session,
            sources=SQLAlchemyImportSourceRepository(session),
            storage=store,
            owner_id=LOCAL_OWNER_ID,
        )
        summary = service.upload_and_import([("checking.ofx", OFX.encode())])
        assert summary.files_processed == 1
        library = service.list_library()
        assert len(library.items) == 1
        source = library.items[0]
        assert source.status.value == "imported"
        assert store.exists(source.storage_key)
        assert store.get(source.storage_key) == OFX.encode()

        again = service.upload_and_import([("checking.ofx", OFX.encode())])
        assert again.files_processed == 0


def test_remove_library_item_deletes_row_and_stored_bytes(tmp_path: Path) -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine)
    store = LocalObjectStore(tmp_path / "object_store")

    with session_factory() as session:
        service = UploadImportService(
            session=session,
            sources=SQLAlchemyImportSourceRepository(session),
            storage=store,
            owner_id=LOCAL_OWNER_ID,
        )
        service.upload_and_import([("checking.ofx", OFX.encode())])
        source = service.list_library().items[0]
        storage_key = source.storage_key
        assert store.exists(storage_key)

        removed = service.remove_library_item(source.id)
        assert removed == "checking.ofx"
        assert service.list_library().items == []
        assert not store.exists(storage_key)
