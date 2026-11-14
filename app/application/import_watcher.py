from __future__ import annotations

import logging
from threading import Event, Thread

from app.application.imports.upload_import_service import UploadImportService
from app.core.authentication import LOCAL_OWNER_ID
from app.core.config import get_settings
from app.core.local_settings import get_csv_import_directory
from app.infrastructure.database import get_session
from app.infrastructure.import_source_repository import SQLAlchemyImportSourceRepository
from app.infrastructure.storage import build_object_storage

logger = logging.getLogger(__name__)


class ImportFolderWatcher:
    def __init__(self, interval_seconds: float = 2.0) -> None:
        self._interval_seconds = interval_seconds
        self._stop_event = Event()
        self._thread: Thread | None = None

    def start(self) -> None:
        if get_settings().auth_mode != "local":
            return
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = Thread(target=self._run, name="import-folder-watcher", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread:
            self._thread.join(timeout=5)

    def _run(self) -> None:
        while not self._stop_event.is_set():
            directory = get_csv_import_directory()
            if directory:
                for session in get_session(LOCAL_OWNER_ID):
                    try:
                        settings = get_settings()
                        UploadImportService(
                            session=session,
                            sources=SQLAlchemyImportSourceRepository(session),
                            storage=build_object_storage(settings, LOCAL_OWNER_ID),
                            owner_id=LOCAL_OWNER_ID,
                        ).scan_local_directory(directory)
                    except Exception:
                        session.rollback()
                        logger.exception("Automatic import-folder scan failed")
            self._stop_event.wait(self._interval_seconds)


import_folder_watcher = ImportFolderWatcher()
