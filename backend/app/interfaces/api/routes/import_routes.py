from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.application.csv_import_service import CsvImportService
from app.application.imports.upload_import_service import (
    MAX_IMPORT_BATCH_BYTES,
    MAX_IMPORT_FILE_BYTES,
    MAX_IMPORT_FILES,
    UploadImportService,
)
from app.core.authentication import CurrentUser, get_current_user, require_local_user
from app.core.config import Settings, get_settings
from app.core.local_settings import get_user_import_directory, set_csv_import_directory
from app.core.plan_limits import PlanLimitReached
from app.infrastructure.database import is_database_reachable
from app.infrastructure.import_source_repository import SQLAlchemyImportSourceRepository
from app.infrastructure.repositories import SQLAlchemyCsvImportRepository
from app.infrastructure.storage import build_object_storage
from app.interfaces.api.dependencies import get_db_session
from app.interfaces.api.routes.billing import current_plan
from app.interfaces.schemas import (
    CsvBatchImportResponse,
    CsvDirectorySettingsResponse,
    CsvDirectorySettingsUpdateRequest,
    ImportDataClearResponse,
    ImportInboxItemResponse,
    ImportInboxResponse,
)

router = APIRouter(prefix="/import", tags=["import"])


def _upload_service(
    session: Session,
    user: CurrentUser,
    settings: Settings,
) -> UploadImportService:
    return UploadImportService(
        session=session,
        sources=SQLAlchemyImportSourceRepository(session),
        storage=build_object_storage(settings, user.owner_id),
        owner_id=user.owner_id,
        # The local desktop app has no plan limits.
        plan_id=None if user.local else current_plan(session, user, settings),
    )


def _plan_limit_error(exc: PlanLimitReached) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_402_PAYMENT_REQUIRED,
        detail=str(exc),
        headers={"X-Emerald-Premium": "required"},
    )


@router.get("/directory", response_model=CsvDirectorySettingsResponse)
def get_csv_directory_settings(
    user: CurrentUser = Depends(get_current_user),
) -> CsvDirectorySettingsResponse:
    return CsvDirectorySettingsResponse(
        directory_path=str(get_user_import_directory(user)) if user.local else None
    )


@router.get("/inbox", response_model=ImportInboxResponse)
def get_import_inbox(
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> ImportInboxResponse:
    directory_path = str(get_user_import_directory(user)) if user.local else ""
    snapshot = _upload_service(session, user, settings).list_library(
        watching=user.local and Path(directory_path).expanduser().is_dir() if directory_path else False,
        directory_path=directory_path,
    )
    return ImportInboxResponse(
        watching=snapshot.watching and user.local,
        directory_path=snapshot.directory_path if user.local else "",
        items=[
            ImportInboxItemResponse(
                id=item.id,
                file_name=item.file_name,
                file_path=item.storage_key if user.local else item.file_name,
                size_bytes=item.size_bytes,
                modified_at=item.modified_at,
                status=item.status.value,
                message=item.message,
                kind=item.kind,
                accounts=item.accounts,
                holdings=item.holdings,
                transactions=item.transactions,
                discovered_at=item.discovered_at,
                imported_at=item.imported_at,
            )
            for item in snapshot.items
        ],
    )


@router.put("/directory", response_model=CsvDirectorySettingsResponse)
def save_csv_directory_settings(
    request: CsvDirectorySettingsUpdateRequest,
    user: CurrentUser = Depends(require_local_user),
) -> CsvDirectorySettingsResponse:
    directory_path = request.directory_path.strip()
    if not directory_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Directory path is required.",
        )
    set_csv_import_directory(directory_path)
    return CsvDirectorySettingsResponse(directory_path=directory_path)


@router.delete("/data", response_model=ImportDataClearResponse)
def clear_imported_data(
    session: Session = Depends(get_db_session, scope="function"),
) -> ImportDataClearResponse:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The local database is unavailable.",
        )

    try:
        totals = CsvImportService(SQLAlchemyCsvImportRepository(session)).clear_imported_data()
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Imported data could not be cleared from the database.",
        ) from exc

    return ImportDataClearResponse(**totals)


@router.post("/directory/run", response_model=CsvBatchImportResponse)
def import_csv_directory(
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(require_local_user),
    settings: Settings = Depends(get_settings),
) -> CsvBatchImportResponse:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The local database is unavailable.",
        )

    directory_path = str(get_user_import_directory(user))
    if not directory_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Set an import directory before running a folder import.",
        )

    try:
        summary = _upload_service(session, user, settings).scan_local_directory(directory_path)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="The import could not be saved to the database.",
        ) from exc

    return CsvBatchImportResponse.from_domain(summary)


@router.post("/csv", response_model=CsvBatchImportResponse)
async def import_csv_files(
    files: list[UploadFile] = File(...),
    institution: str | None = Form(default=None),
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> CsvBatchImportResponse:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The local database is unavailable.",
        )

    if not files:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select at least one CSV, PDF, OFX, or QFX file to import.",
        )
    if len(files) > MAX_IMPORT_FILES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"Select no more than {MAX_IMPORT_FILES} files at a time.",
        )

    payloads: list[tuple[str, bytes]] = []
    total_bytes = 0
    for upload in files:
        if not upload.filename or not upload.filename.lower().endswith(
            (".csv", ".pdf", ".ofx", ".qfx")
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unsupported file type: {upload.filename or 'unknown'}",
            )
        content = await upload.read(MAX_IMPORT_FILE_BYTES + 1)
        if len(content) > MAX_IMPORT_FILE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=(
                    f"{Path(upload.filename).name} exceeds the "
                    f"{MAX_IMPORT_FILE_BYTES // (1024 * 1024)} MB file limit."
                ),
            )
        total_bytes += len(content)
        if total_bytes > MAX_IMPORT_BATCH_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="The selected files exceed the 25 MB total import limit.",
            )
        payloads.append((Path(upload.filename).name, content))

    try:
        summary = _upload_service(session, user, settings).upload_and_import(
            payloads,
            institution_name=institution,
        )
    except PlanLimitReached as exc:
        raise _plan_limit_error(exc) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="The import could not be saved to the database.",
        ) from exc

    return CsvBatchImportResponse.from_domain(summary)


@router.post("/inbox/{file_id}/retry", response_model=CsvBatchImportResponse)
def retry_failed_import(
    file_id: UUID,
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> CsvBatchImportResponse:
    try:
        summary = _upload_service(session, user, settings).retry(file_id)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except PlanLimitReached as exc:
        raise _plan_limit_error(exc) from exc
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(400, str(exc)) from exc
    return CsvBatchImportResponse.from_domain(summary)


@router.post("/inbox/{file_id}/reprocess", response_model=CsvBatchImportResponse)
def reprocess_import(
    file_id: UUID,
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> CsvBatchImportResponse:
    try:
        summary = _upload_service(session, user, settings).reprocess(file_id)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except PlanLimitReached as exc:
        raise _plan_limit_error(exc) from exc
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(400, str(exc)) from exc
    return CsvBatchImportResponse.from_domain(summary)


@router.delete("/inbox/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_import_library_item(
    file_id: UUID,
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> None:
    try:
        _upload_service(session, user, settings).remove_library_item(file_id)
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="The import library entry could not be removed.",
        ) from exc
