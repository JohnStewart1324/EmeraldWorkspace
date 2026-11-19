from __future__ import annotations

import hashlib
import logging
import mimetypes
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from pathlib import Path
from threading import Lock
from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.application.csv_directory_loader import CsvFilePayload
from app.application.csv_import_service import CsvBatchImportSummary, CsvImportService
from app.application.csv_parser import parse_file_import
from app.core.plan_limits import PlanLimitReached, limits_for, plan_name
from app.domain.imports.entities import ImportSource, ImportStatus
from app.domain.imports.repositories import ImportSourceRepository, ObjectStorage
from app.infrastructure.import_source_repository import new_import_source
from app.infrastructure.plan_usage import (
    STATEMENT_IMPORTS,
    add_usage,
    apply_account_limit,
    usage_count,
)
from app.infrastructure.repositories import SQLAlchemyCsvImportRepository

SUPPORTED_IMPORT_EXTENSIONS = {".csv", ".pdf", ".ofx", ".qfx"}
MAX_IMPORT_FILES = 10
MAX_IMPORT_FILE_BYTES = 8 * 1024 * 1024
MAX_IMPORT_BATCH_BYTES = 25 * 1024 * 1024
_import_lock = Lock()
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class ImportLibrarySnapshot:
    watching: bool
    directory_path: str
    items: list[ImportSource]


class UploadImportService:
    """Website-oriented import use case: persist raw files, then parse into the portfolio."""

    def __init__(
        self,
        session: Session,
        sources: ImportSourceRepository,
        storage: ObjectStorage,
        owner_id: str,
        plan_id: str | None = None,
    ) -> None:
        self._session = session
        self._sources = sources
        self._storage = storage
        self._owner_id = owner_id
        # None (the local desktop app) has no plan limits.
        self._plan_id = plan_id
        if plan_id is not None:
            apply_account_limit(session, plan_id)
        self._importer = CsvImportService(SQLAlchemyCsvImportRepository(session))

    def list_library(self, *, watching: bool = False, directory_path: str = "") -> ImportLibrarySnapshot:
        return ImportLibrarySnapshot(
            watching=watching,
            directory_path=directory_path,
            items=self._sources.list_recent(),
        )

    def upload_and_import(
        self,
        files: list[tuple[str, bytes]],
        institution_name: str | None = None,
    ) -> CsvBatchImportSummary:
        if not files:
            raise ValueError("Select at least one CSV, PDF, OFX, or QFX file to import.")
        if len(files) > MAX_IMPORT_FILES:
            raise ValueError(f"Select no more than {MAX_IMPORT_FILES} files at a time.")
        total_bytes = 0
        for file_name, content in files:
            if len(content) > MAX_IMPORT_FILE_BYTES:
                raise ValueError(
                    f"{Path(file_name).name} exceeds the {MAX_IMPORT_FILE_BYTES // (1024 * 1024)} MB file limit."
                )
            total_bytes += len(content)
        if total_bytes > MAX_IMPORT_BATCH_BYTES:
            raise ValueError("The selected files exceed the 25 MB total import limit.")
        summaries = []
        limit_messages: list[str] = []
        with _import_lock:
            for file_name, content in files:
                try:
                    summary = self._ingest_one(file_name, content, institution_name=institution_name)
                except PlanLimitReached as exc:
                    limit_messages.append(str(exc))
                    continue
                if summary is not None:
                    summaries.append(summary)
        if limit_messages and not summaries:
            raise PlanLimitReached(limit_messages[0])
        batch = self._batch(summaries)
        if limit_messages:
            skipped = len(limit_messages)
            noun = "file was" if skipped == 1 else "files were"
            batch = replace(batch, warning=f"{skipped} {noun} not imported. {limit_messages[0]}")
        return batch

    def retry(self, import_id: UUID) -> CsvBatchImportSummary:
        source = self._sources.get(import_id)
        if source is None:
            raise LookupError("Import not found.")
        if not self._storage.exists(source.storage_key):
            raise FileNotFoundError("The original file is unavailable. Upload it again to retry.")
        content = self._storage.get(source.storage_key)
        with _import_lock:
            summary = self._ingest_one(
                source.file_name,
                content,
                existing=source,
                institution_name=source.institution_name,
            )
        return self._batch([summary] if summary else [])

    def reprocess(self, import_id: UUID) -> CsvBatchImportSummary:
        """Reparse an imported file with current parsing rules, preserving old rows."""
        source = self._sources.get(import_id)
        if source is None:
            raise LookupError("Import not found.")
        if source.status != ImportStatus.IMPORTED:
            raise ValueError("Only imported files can be reprocessed.")
        if not self._storage.exists(source.storage_key):
            raise FileNotFoundError("The original file is unavailable. Upload it again to reprocess.")
        content = self._storage.get(source.storage_key)
        with _import_lock:
            summary = self._ingest_one(source.file_name, content, existing=source, reprocessing=True)
        return self._batch([summary] if summary else [])

    def remove_library_item(self, import_id: UUID) -> str:
        """Remove a library row and its stored bytes when unused. Portfolio rows stay intact."""
        source = self._sources.get(import_id)
        if source is None:
            raise LookupError("Import not found.")
        storage_key = source.storage_key
        file_name = source.file_name
        if not self._sources.delete(import_id):
            raise LookupError("Import not found.")
        if storage_key and self._sources.count_with_storage_key(storage_key) == 0:
            try:
                self._storage.delete(storage_key)
            except Exception:
                # Library row is already gone; orphaned bytes can be cleaned later.
                pass
        return file_name

    def scan_local_directory(self, directory_path: str) -> CsvBatchImportSummary:
        """Desktop compatibility: discover files on disk, then store + import them."""
        root = Path(directory_path).expanduser()
        root.mkdir(parents=True, exist_ok=True)
        files: list[tuple[str, bytes]] = []
        for path in sorted(root.iterdir()):
            if path.is_file() and path.suffix.lower() in SUPPORTED_IMPORT_EXTENSIONS:
                try:
                    files.append((path.name, path.read_bytes()))
                except OSError:
                    continue
        if not files:
            # An empty watch folder means "nothing new", not a user error.
            return CsvBatchImportSummary(
                files_processed=0, accounts=0, securities=0, holdings=0, transactions=0, files=[]
            )
        return self.upload_and_import(files)

    def _ingest_one(
        self,
        file_name: str,
        content: bytes,
        existing: ImportSource | None = None,
        institution_name: str | None = None,
        reprocessing: bool = False,
    ):
        safe_name = Path(file_name).name
        if Path(safe_name).suffix.lower() not in SUPPORTED_IMPORT_EXTENSIONS:
            raise ValueError(f"Unsupported file type: {safe_name}")

        content_hash = hashlib.sha256(content).hexdigest()
        # One object per content hash; library rows are unique per owner/hash/name.
        storage_key = f"{content_hash[:2]}/{content_hash}"
        modified_at = datetime.now(UTC)

        imported = self._sources.find_imported_by_content_hash(content_hash)
        known = existing or self._sources.find_by_content_hash_and_name(content_hash, safe_name)

        # Same bytes already imported under this exact name → no-op.
        if (
            existing is None
            and known is not None
            and known.status == ImportStatus.IMPORTED
            and known.content_hash == content_hash
        ):
            return None

        # Same bytes already imported under another name → library duplicate row.
        if existing is None and imported is not None and (
            known is None or known.id != imported.id
        ):
            source = known or new_import_source(
                owner_id=self._owner_id,
                file_name=safe_name,
                content_hash=content_hash,
                size_bytes=len(content),
                storage_key=storage_key,
                modified_at=modified_at,
            )
            if not self._storage.exists(storage_key):
                self._storage.put(
                    storage_key, content, content_type=mimetypes.guess_type(safe_name)[0]
                )
            source.storage_key = storage_key
            source.file_name = safe_name
            source.mark_duplicate(imported.file_name)
            self._sources.save(source)
            return None

        # Each new statement uses one of the month's imports (Basic: 5).
        # Reparsing a file already imported, and exact duplicates above, use none.
        counts_toward_allowance = not reprocessing
        if counts_toward_allowance:
            self._check_import_allowance()

        source = known or new_import_source(
            owner_id=self._owner_id,
            file_name=safe_name,
            content_hash=content_hash,
            size_bytes=len(content),
            storage_key=storage_key,
            modified_at=modified_at,
        )

        if not self._storage.exists(storage_key):
            content_type = mimetypes.guess_type(safe_name)[0]
            self._storage.put(storage_key, content, content_type=content_type)
        source.storage_key = storage_key
        source.file_name = safe_name
        source.size_bytes = len(content)
        source.modified_at = modified_at

        source.status = ImportStatus.DETECTED
        source.message = None
        source.institution_name = institution_name or source.institution_name
        source = self._sources.save(source)

        try:
            parsed = parse_file_import(
                safe_name,
                content,
                fallback_at=modified_at,
                institution_name=source.institution_name,
            )
            summary = self._importer.import_payloads(
                [
                    CsvFilePayload(
                        file_name=safe_name,
                        content=content,
                        sort_at=parsed.sort_at,
                        imported_at=parsed.imported_at,
                        institution_name=source.institution_name,
                    )
                ]
            )
            file_summary = summary.files[0]
            source.mark_imported(
                kind=file_summary.kind.value,
                accounts=file_summary.accounts,
                holdings=file_summary.holdings,
                transactions=file_summary.transactions,
                imported_at=datetime.now(UTC),
            )
            if counts_toward_allowance and self._plan_id is not None:
                add_usage(self._session, self._owner_id, STATEMENT_IMPORTS)
            self._sources.save(source)
            return file_summary
        except Exception as exc:
            # Parser ValueErrors are written for the user. Anything else (a PDF or
            # CSV library error, a database error) is internal: log it and show a
            # plain explanation instead of the raw text.
            if isinstance(exc, ValueError):
                message = str(exc)
            else:
                logger.warning("import_failed", exc_info=True, extra={"error_type": type(exc).__name__})
                message = (
                    f"{safe_name} could not be read. Upload the file exactly as your bank or "
                    "brokerage exported it."
                )
            if isinstance(exc, (SQLAlchemyError, PlanLimitReached)):
                # Nothing from a failed file (or one that would pass the plan's
                # account limit) is kept.
                self._session.rollback()
            source.mark_error(message)
            self._sources.save(source)
            if isinstance(exc, PlanLimitReached):
                raise
            return None

    def _check_import_allowance(self) -> None:
        if self._plan_id is None:
            return
        limit = limits_for(self._plan_id).statement_imports_per_month
        if limit is None:
            return
        if usage_count(self._session, self._owner_id, STATEMENT_IMPORTS) >= limit:
            raise PlanLimitReached(
                f"Your {plan_name(self._plan_id)} plan includes {limit} statement imports per month. "
                "Upgrade to Plus or Pro for unlimited imports, or import again next month."
            )

    def _batch(self, summaries: list) -> CsvBatchImportSummary:
        return CsvBatchImportSummary(
            files_processed=len(summaries),
            accounts=max((item.accounts for item in summaries), default=0),
            securities=max((item.securities for item in summaries), default=0),
            holdings=sum(item.holdings for item in summaries),
            transactions=sum(item.transactions for item in summaries),
            files=summaries,
        )
