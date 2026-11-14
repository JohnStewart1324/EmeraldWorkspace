from fastapi import APIRouter, HTTPException, status

from app.core.config import get_settings
from app.infrastructure.database import is_database_reachable

router = APIRouter(tags=["health"])


@router.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/ready")
def readiness_check() -> dict[str, str]:
    settings = get_settings()
    database_ready = is_database_reachable()
    storage_ready = settings.import_storage_backend != "s3" or bool(settings.s3_import_bucket)
    if not database_ready or not storage_ready:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Required production dependencies are not ready.",
        )
    return {"status": "ready"}
