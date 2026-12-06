"""Build private, user-scoped data export archives."""

from __future__ import annotations

import json
import re
import zipfile
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import PurePath
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.inspection import inspect
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.infrastructure.models import (
    AccountModel,
    CheckingStatementModel,
    ConsentRecordModel,
    FireAssumptionsModel,
    OnboardingResponseModel,
    HoldingModel,
    ImportFileModel,
    IntegrationConnectionModel,
    InvestmentTransactionModel,
    PlanUsageModel,
    PortfolioAIUsageModel,
    SavingsGoalModel,
    SecurityModel,
    UpgradeReminderModel,
)
from app.infrastructure.storage import build_object_storage
from app.infrastructure.storage.local_object_store import LocalObjectStore
from app.infrastructure.storage.s3_object_store import S3ObjectStore

EXPORT_TTL_SECONDS = 15 * 60
LOCAL_EXPORT_TTL_SECONDS = 60 * 60
EXPORT_PREFIX = "exports"

_EXPORT_MODELS = (
    AccountModel,
    CheckingStatementModel,
    ConsentRecordModel,
    FireAssumptionsModel,
    HoldingModel,
    OnboardingResponseModel,
    ImportFileModel,
    IntegrationConnectionModel,
    InvestmentTransactionModel,
    PlanUsageModel,
    PortfolioAIUsageModel,
    SavingsGoalModel,
    SecurityModel,
    UpgradeReminderModel,
)
_SENSITIVE_COLUMNS = {"encrypted_access_token"}
_SAFE_NAME = re.compile(r"[^A-Za-z0-9._-]+")


@dataclass(frozen=True)
class ExportArtifact:
    export_id: UUID
    key: str
    download_url: str
    expires_at: datetime
    source_files_included: int


def create_export(session: Session, settings: Settings, owner_id: str) -> ExportArtifact:
    """Create an archive containing only records visible in the owner's session."""
    export_id = uuid4()
    created_at = datetime.now(UTC)
    payloads: dict[str, bytes] = {}
    manifest: dict[str, Any] = {
        "format": "emerald-portfolio-export",
        "version": 1,
        "created_at": created_at.isoformat(),
        "notes": [
            "Integration access tokens are intentionally excluded.",
            "Original source files are included only when still available in private storage.",
        ],
    }

    for model in _EXPORT_MODELS:
        rows = session.scalars(select(model)).all()
        table_name = model.__tablename__
        payloads[f"data/{table_name}.json"] = json.dumps(
            [_serialize_row(row) for row in rows], indent=2, sort_keys=True
        ).encode("utf-8")

    import_storage = build_object_storage(settings, owner_id)
    source_files: list[dict[str, Any]] = []
    source_payloads: dict[str, bytes] = {}
    import_rows = session.scalars(select(ImportFileModel)).all()
    for index, row in enumerate(import_rows, start=1):
        storage_key = row.storage_key or row.file_path
        if not storage_key:
            continue
        try:
            content = import_storage.get(storage_key)
        except (FileNotFoundError, OSError):
            continue
        except Exception:
            # A missing or inaccessible source file should not prevent the
            # user from receiving the structured database portion of the export.
            continue
        file_name = _safe_filename(row.file_name or PurePath(storage_key).name)
        archive_name = f"source-files/{index:04d}-{file_name}"
        source_payloads[archive_name] = content
        source_files.append(
            {
                "archive_name": archive_name,
                "file_name": row.file_name,
                "content_hash": row.content_hash,
                "size_bytes": row.size_bytes,
                "status": row.status,
            }
        )

    manifest["source_files"] = source_files
    payloads["manifest.json"] = json.dumps(manifest, indent=2, sort_keys=True).encode("utf-8")

    from io import BytesIO

    archive = BytesIO()
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
        for name, content in payloads.items():
            bundle.writestr(name, content)
        for name, content in source_payloads.items():
            bundle.writestr(name, content)

    storage, key, expires_at, expires_in = _export_storage(settings, owner_id, export_id)
    storage.put(key, archive.getvalue(), content_type="application/zip")
    if isinstance(storage, S3ObjectStore):
        download_url = storage.presigned_get_url(
            key, expires_in=expires_in, filename=f"emerald-portfolio-export-{export_id}.zip"
        )
    else:
        download_url = f"/api/data-export/download/{export_id}"
    return ExportArtifact(
        export_id=export_id,
        key=key,
        download_url=download_url,
        expires_at=expires_at,
        source_files_included=len(source_payloads),
    )


def get_local_export(settings: Settings, owner_id: str, export_id: UUID) -> bytes | None:
    storage, key, expires_at, _ = _export_storage(settings, owner_id, export_id)
    if not isinstance(storage, LocalObjectStore):
        return None
    if datetime.now(UTC) >= expires_at:
        if storage.exists(key):
            storage.delete(key)
        return None
    if not storage.exists(key):
        return None
    return storage.get(key)


def _export_storage(settings: Settings, owner_id: str, export_id: UUID):
    if settings.import_storage_backend == "s3" and settings.s3_import_bucket:
        storage = S3ObjectStore(
            bucket=settings.s3_import_bucket,
            region=settings.aws_region,
            prefix=EXPORT_PREFIX,
        )
        return (
            storage,
            f"{_owner_hash(owner_id)}/{export_id}.zip",
            datetime.now(UTC) + timedelta(seconds=EXPORT_TTL_SECONDS),
            EXPORT_TTL_SECONDS,
        )
    storage = LocalObjectStore(settings.resolved_data_dir / "object_store" / _owner_hash(owner_id))
    return (
        storage,
        f"{EXPORT_PREFIX}/{export_id}.zip",
        datetime.now(UTC) + timedelta(seconds=LOCAL_EXPORT_TTL_SECONDS),
        LOCAL_EXPORT_TTL_SECONDS,
    )


def _serialize_row(row: Any) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for column in inspect(row).mapper.columns:
        if column.key in _SENSITIVE_COLUMNS:
            continue
        value = getattr(row, column.key)
        if column.key == "file_path" and value:
            value = PurePath(value).name
        result[column.key] = _json_value(value)
    return result


def _json_value(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, UUID):
        return str(value)
    if hasattr(value, "isoformat") and not isinstance(value, (str, bytes)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    return value


def _safe_filename(value: str) -> str:
    safe = _SAFE_NAME.sub("-", PurePath(value).name).strip(".-")
    return safe[:180] or "source-file"


def _owner_hash(owner_id: str) -> str:
    import hashlib

    return hashlib.sha256(owner_id.encode()).hexdigest()
