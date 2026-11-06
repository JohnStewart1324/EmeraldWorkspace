from app.core.config import Settings
from app.infrastructure.storage.local_object_store import LocalObjectStore
from app.infrastructure.storage.s3_object_store import S3ObjectStore
from app.domain.imports.repositories import ObjectStorage


def build_object_storage(settings: Settings, owner_id: str) -> ObjectStorage:
    if settings.import_storage_backend == "s3" and settings.s3_import_bucket:
        return S3ObjectStore(
            bucket=settings.s3_import_bucket,
            region=settings.aws_region,
            prefix=settings.s3_import_prefix,
            owner_id=owner_id,
        )
    return LocalObjectStore(settings.resolved_data_dir / "object_store" / _safe_owner(owner_id))


def _safe_owner(owner_id: str) -> str:
    import hashlib

    return hashlib.sha256(owner_id.encode()).hexdigest()
