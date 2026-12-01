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


# --- Plan limits -----------------------------------------------------------

import pytest  # noqa: E402

from app.core.plan_limits import PlanLimitReached  # noqa: E402
from app.infrastructure.models import AccountModel  # noqa: E402
from app.infrastructure.plan_usage import STATEMENT_IMPORTS, usage_count  # noqa: E402


def _ofx(account: str, fitid: str = "one", amount: str = "10.00") -> bytes:
    return (
        OFX.replace("<ACCTID>123456789", f"<ACCTID>{account}")
        .replace("<FITID>one", f"<FITID>{fitid}")
        .replace("<TRNAMT>10.00", f"<TRNAMT>{amount}")
        .encode()
    )


def _service(session, tmp_path: Path, plan_id: str | None, owner: str = "oidc:alice"):
    return UploadImportService(
        session=session,
        sources=SQLAlchemyImportSourceRepository(session),
        storage=LocalObjectStore(tmp_path / "object_store"),
        owner_id=owner,
        plan_id=plan_id,
    )


def _session(tmp_path: Path):
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


def _accounts(session) -> int:
    return session.query(AccountModel).count()


def test_basic_plan_holds_two_accounts_and_a_third_changes_nothing(tmp_path: Path) -> None:
    with _session(tmp_path) as session:
        service = _service(session, tmp_path, "basic")
        service.upload_and_import([("one.ofx", _ofx("111111111"))])
        service.upload_and_import([("two.ofx", _ofx("222222222"))])
        assert _accounts(session) == 2

        with pytest.raises(PlanLimitReached, match="Basic plan includes up to 2 accounts"):
            service.upload_and_import([("three.ofx", _ofx("333333333"))])
        assert _accounts(session) == 2
        # More statements for an account already held still import.
        more = service.upload_and_import([("one-feb.ofx", _ofx("111111111", "two", "20.00"))])
        assert more.files_processed == 1
        assert _accounts(session) == 2
        # The blocked file is listed with the reason, and did not use an import.
        blocked = [item for item in service.list_library().items if item.file_name == "three.ofx"]
        assert blocked and "up to 2 accounts" in (blocked[0].message or "")
        assert usage_count(session, "oidc:alice", STATEMENT_IMPORTS) == 3


def test_plus_holds_its_total_account_limit(tmp_path: Path) -> None:
    plan_id, limit = "plus", 10
    _assert_total_account_limit(tmp_path, plan_id, limit)


def test_pro_has_no_total_account_limit(tmp_path: Path) -> None:
    with _session(tmp_path) as session:
        service = _service(session, tmp_path, "pro")
        for index in range(16):
            service.upload_and_import([(f"a{index}.ofx", _ofx(f"9{index:08d}"))])
        assert _accounts(session) == 16


def _assert_total_account_limit(tmp_path: Path, plan_id: str, limit: int) -> None:
    with _session(tmp_path) as session:
        service = _service(session, tmp_path, plan_id)
        for index in range(limit):
            service.upload_and_import([(f"a{index}.ofx", _ofx(f"9{index:08d}"))])
        assert _accounts(session) == limit
        with pytest.raises(PlanLimitReached, match=f"up to {limit} accounts"):
            service.upload_and_import([("extra.ofx", _ofx("888888888"))])
        assert _accounts(session) == limit


def test_basic_plan_has_five_statement_imports_a_month(tmp_path: Path) -> None:
    with _session(tmp_path) as session:
        service = _service(session, tmp_path, "basic")
        for index in range(5):
            service.upload_and_import([(f"m{index}.ofx", _ofx("111111111", f"t{index}", f"{index + 1}.00"))])
        # An exact duplicate is skipped without using an import.
        assert service.upload_and_import([("m0.ofx", _ofx("111111111", "t0", "1.00"))]).files_processed == 0
        assert usage_count(session, "oidc:alice", STATEMENT_IMPORTS) == 5

        with pytest.raises(PlanLimitReached, match="5 statement imports per month"):
            service.upload_and_import([("m5.ofx", _ofx("111111111", "t5", "6.00"))])
        # Reprocessing a file already imported does not use an import.
        imported = next(item for item in service.list_library().items if item.file_name == "m0.ofx")
        assert service.reprocess(imported.id).files_processed == 1
        assert usage_count(session, "oidc:alice", STATEMENT_IMPORTS) == 5


def test_a_batch_that_reaches_the_limit_imports_what_fits_and_says_why(tmp_path: Path) -> None:
    with _session(tmp_path) as session:
        service = _service(session, tmp_path, "basic")
        files = [(f"b{index}.ofx", _ofx("111111111", f"b{index}", f"{index + 1}.00")) for index in range(7)]
        summary = service.upload_and_import(files)
        assert summary.files_processed == 5
        assert summary.warning and summary.warning.startswith("2 files were not imported.")


@pytest.mark.parametrize("plan_id", ["plus", "pro"])
def test_paid_plans_have_unlimited_statement_imports(tmp_path: Path, plan_id: str) -> None:
    with _session(tmp_path) as session:
        service = _service(session, tmp_path, plan_id)
        for index in range(8):
            service.upload_and_import([(f"u{index}.ofx", _ofx("111111111", f"u{index}", f"{index + 1}.00"))])
        assert usage_count(session, "oidc:alice", STATEMENT_IMPORTS) == 8


def test_the_local_desktop_app_has_no_plan_limits(tmp_path: Path) -> None:
    with _session(tmp_path) as session:
        service = _service(session, tmp_path, None, owner=LOCAL_OWNER_ID)
        for index in range(4):
            service.upload_and_import([(f"l{index}.ofx", _ofx(f"7{index:08d}", f"l{index}"))])
        assert _accounts(session) == 4
