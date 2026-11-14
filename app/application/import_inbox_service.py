from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from threading import Lock
from uuid import UUID

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.application.csv_directory_loader import CsvFilePayload
from app.application.csv_import_service import CsvBatchImportSummary, CsvImportService
from app.application.csv_parser import parse_file_import
from app.infrastructure.models import ImportFileModel
from app.infrastructure.repositories import SQLAlchemyCsvImportRepository

SUPPORTED_IMPORT_EXTENSIONS = {".csv", ".pdf", ".ofx", ".qfx"}
_scan_lock = Lock()


@dataclass(frozen=True)
class ImportInboxSnapshot:
    watching: bool
    directory_path: str
    items: list[ImportFileModel]


class ImportInboxService:
    def __init__(self, session: Session) -> None:
        self._session = session

    def list_items(self, directory_path: str, limit: int = 100) -> ImportInboxSnapshot:
        items = list(
            self._session.scalars(
                select(ImportFileModel).order_by(desc(ImportFileModel.discovered_at)).limit(limit)
            ).all()
        )
        return ImportInboxSnapshot(
            watching=Path(directory_path).expanduser().is_dir(),
            directory_path=directory_path,
            items=items,
        )

    def scan(
        self, directory_path: str, *, retry_failed: bool = False,
        only_file_id: UUID | None = None,
    ) -> CsvBatchImportSummary:
        root = Path(directory_path).expanduser()
        root.mkdir(parents=True, exist_ok=True)
        imported_summaries = []

        with _scan_lock:
            candidates: list[tuple[datetime, Path, bytes, str, datetime]] = []
            paths = sorted(
                path
                for path in root.iterdir()
                if path.is_file() and path.suffix.lower() in SUPPORTED_IMPORT_EXTENSIONS
            )
            for path in paths:
                try:
                    content = path.read_bytes()
                    modified_at = datetime.fromtimestamp(path.stat().st_mtime, tz=UTC)
                except OSError:
                    continue
                content_hash = hashlib.sha256(content).hexdigest()
                existing = self._session.scalar(
                    select(ImportFileModel).where(
                        ImportFileModel.file_path == str(path.resolve()),
                        ImportFileModel.content_hash == content_hash,
                    )
                )
                if only_file_id is not None and (existing is None or existing.id != only_file_id):
                    continue
                if existing is not None and not (
                    retry_failed and existing.status in {"error", "detected"}
                ):
                    continue

                duplicate = self._session.scalar(
                    select(ImportFileModel).where(
                        ImportFileModel.content_hash == content_hash,
                        ImportFileModel.status == "imported",
                    )
                )
                record = existing or ImportFileModel(
                    file_path=str(path.resolve()),
                    file_name=path.name,
                    content_hash=content_hash,
                    size_bytes=len(content),
                    modified_at=modified_at,
                    status="duplicate" if duplicate else "detected",
                    message=(
                        f"Same content as {duplicate.file_name}; skipped." if duplicate else None
                    ),
                )
                record.status = "duplicate" if duplicate else "detected"
                record.message = (
                    f"Same content as {duplicate.file_name}; skipped." if duplicate else None
                )
                self._session.add(record)
                self._session.commit()
                if duplicate:
                    continue

                try:
                    parsed = parse_file_import(path.name, content, fallback_at=modified_at)
                except (OSError, ValueError) as exc:
                    record.status = "error"
                    record.message = str(exc)
                    self._session.commit()
                    continue
                candidates.append((parsed.sort_at, path, content, content_hash, modified_at))

            importer = CsvImportService(SQLAlchemyCsvImportRepository(self._session))
            for _, path, content, content_hash, modified_at in sorted(
                candidates, key=lambda item: item[0]
            ):
                record = self._session.scalar(
                    select(ImportFileModel).where(
                        ImportFileModel.file_path == str(path.resolve()),
                        ImportFileModel.content_hash == content_hash,
                    )
                )
                if record is None:
                    continue
                try:
                    duplicate = self._session.scalar(select(ImportFileModel).where(
                        ImportFileModel.content_hash == content_hash,
                        ImportFileModel.status == "imported",
                        ImportFileModel.id != record.id,
                    ))
                    if duplicate is not None:
                        record.status = "duplicate"
                        record.message = f"Same content as {duplicate.file_name}; skipped."
                        self._session.commit()
                        continue
                    parsed = parse_file_import(path.name, content, fallback_at=modified_at)
                    summary = importer.import_payloads(
                        [
                            CsvFilePayload(
                                file_name=path.name,
                                content=content,
                                sort_at=parsed.sort_at,
                                imported_at=parsed.imported_at,
                            )
                        ]
                    )
                    file_summary = summary.files[0]
                    record.status = "imported"
                    record.kind = file_summary.kind.value
                    record.accounts = file_summary.accounts
                    record.holdings = file_summary.holdings
                    record.transactions = file_summary.transactions
                    record.imported_at = datetime.now(UTC)
                    record.message = "Imported automatically."
                    self._session.commit()
                    imported_summaries.append(file_summary)
                except Exception as exc:
                    self._session.rollback()
                    record = self._session.scalar(
                        select(ImportFileModel).where(
                            ImportFileModel.file_path == str(path.resolve()),
                            ImportFileModel.content_hash == content_hash,
                        )
                    )
                    if record is not None:
                        record.status = "error"
                        record.message = str(exc)
                        self._session.commit()

        return CsvBatchImportSummary(
            files_processed=len(imported_summaries),
            accounts=max((item.accounts for item in imported_summaries), default=0),
            securities=max((item.securities for item in imported_summaries), default=0),
            holdings=sum(item.holdings for item in imported_summaries),
            transactions=sum(item.transactions for item in imported_summaries),
            files=imported_summaries,
        )
