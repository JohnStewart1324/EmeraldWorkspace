from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.authentication import CurrentUser, get_current_user
from app.core.config import Settings, get_settings
from app.core.rate_limit import data_export_limiter
from app.infrastructure.data_export import (
    EXPORT_TTL_SECONDS,
    create_export,
    get_local_export,
)
from app.interfaces.api.dependencies import get_db_session
from app.interfaces.schemas import DataExportResponse

router = APIRouter(prefix="/data-export", tags=["data-export"])


@router.post("", response_model=DataExportResponse)
def request_data_export(
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> DataExportResponse:
    data_export_limiter.enforce(user.owner_id, "data export")
    try:
        artifact = create_export(session, settings, user.owner_id)
    except (OSError, ValueError, SQLAlchemyError) as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Your data export could not be prepared. Please retry.",
        ) from exc
    hosted_storage = settings.import_storage_backend == "s3" and bool(settings.s3_import_bucket)
    expires_in = EXPORT_TTL_SECONDS if hosted_storage else 60 * 60
    return DataExportResponse(
        download_url=artifact.download_url,
        expires_at=artifact.expires_at,
        expires_in_seconds=expires_in,
        source_files_included=artifact.source_files_included,
    )


@router.get("/download/{export_id}")
def download_local_export(
    export_id: UUID,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> Response:
    content = get_local_export(settings, user.owner_id, export_id)
    if content is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Export expired or not found.",
        )
    return Response(
        content=content,
        media_type="application/zip",
        headers={
            "Content-Disposition": (
                f'attachment; filename="emerald-portfolio-export-{export_id}.zip"'
            )
        },
    )
