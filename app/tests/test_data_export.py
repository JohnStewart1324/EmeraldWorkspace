from datetime import UTC, datetime

from sqlalchemy import create_engine

from app.core.config import Settings
from app.infrastructure.data_export import create_export, get_local_export
from app.infrastructure.database import Base
from app.infrastructure.models import AccountModel, ImportFileModel
from app.infrastructure.storage import build_object_storage
from app.infrastructure.user_session import UserSession


def test_data_export_is_user_scoped_and_contains_source_files(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("PORTFOLIO_TRACKER_DATA_DIR", str(tmp_path))
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    settings = Settings(app_env="test", import_storage_backend="local")
    owner_id = "owner-test"
    storage = build_object_storage(settings, owner_id)
    storage.put("imports/source.csv", b"account,amount\nchecking,10\n")

    with UserSession(bind=engine, owner_id=owner_id) as session:
        session.add(
            AccountModel(
                owner_id=owner_id,
                provider="test",
                provider_account_id="1",
                name="Checking",
                account_type="checking",
                institution_name="Test Bank",
            )
        )
        session.add(
            ImportFileModel(
                owner_id=owner_id,
                file_path="source.csv",
                storage_key="imports/source.csv",
                file_name="source.csv",
                content_hash="a" * 64,
                size_bytes=29,
                modified_at=datetime.now(UTC),
                status="imported",
            )
        )
        session.commit()
        artifact = create_export(session, settings, owner_id)

    archive = get_local_export(settings, owner_id, artifact.export_id)
    assert archive is not None
    assert archive[:2] == b"PK"
    assert artifact.source_files_included == 1
