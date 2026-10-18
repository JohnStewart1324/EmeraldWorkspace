from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.application.csv_import_service import CsvImportService
from app.core.local_settings import get_csv_import_directory, set_csv_import_directory
from app.infrastructure.database import is_database_reachable
from app.infrastructure.repositories import SQLAlchemyCsvImportRepository
from app.interfaces.api.dependencies import get_db_session
from app.interfaces.schemas import (
    CsvBatchImportResponse,
    CsvDirectorySettingsResponse,
    CsvDirectorySettingsUpdateRequest,
    ImportDataClearResponse,
)

router = APIRouter(prefix="/import", tags=["import"])


def _import_service(session: Session) -> CsvImportService:
    return CsvImportService(SQLAlchemyCsvImportRepository(session))


@router.get("/directory", response_model=CsvDirectorySettingsResponse)
def get_csv_directory_settings() -> CsvDirectorySettingsResponse:
    return CsvDirectorySettingsResponse(directory_path=get_csv_import_directory())


@router.put("/directory", response_model=CsvDirectorySettingsResponse)
def save_csv_directory_settings(
    request: CsvDirectorySettingsUpdateRequest,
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
    session: Session = Depends(get_db_session),
) -> ImportDataClearResponse:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PostgreSQL is required before local import data can be cleared.",
        )

    try:
        totals = _import_service(session).clear_imported_data()
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Imported data could not be cleared from the database.",
        ) from exc

    return ImportDataClearResponse(**totals)


@router.post("/directory/run", response_model=CsvBatchImportResponse)
def import_csv_directory(
    session: Session = Depends(get_db_session),
) -> CsvBatchImportResponse:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PostgreSQL is required before importing CSV or PDF files.",
        )

    directory_path = get_csv_import_directory()
    if not directory_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Set an import directory before running a folder import.",
        )

    service = _import_service(session)
    try:
        summary = service.import_directory(directory_path)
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
    session: Session = Depends(get_db_session),
) -> CsvBatchImportResponse:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PostgreSQL is required before importing CSV or PDF files.",
        )

    if not files:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select at least one CSV or PDF file to import.",
        )

    payloads: list[tuple[str, bytes]] = []
    for upload in files:
        if not upload.filename or not upload.filename.lower().endswith((".csv", ".pdf")):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unsupported file type: {upload.filename or 'unknown'}",
            )
        raw = await upload.read()
        payloads.append((upload.filename, raw))

    service = _import_service(session)
    try:
        summary = service.import_files(payloads)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="The import could not be saved to the database.",
        ) from exc

    return CsvBatchImportResponse.from_domain(summary)
