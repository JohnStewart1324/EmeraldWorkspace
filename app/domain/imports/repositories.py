from typing import Protocol
from uuid import UUID

from app.domain.imports.entities import ImportSource


class ObjectStorage(Protocol):
    """Persists raw import bytes outside the relational database."""

    def put(self, key: str, content: bytes, content_type: str | None = None) -> None:
        ...

    def get(self, key: str) -> bytes:
        ...

    def exists(self, key: str) -> bool:
        ...

    def delete(self, key: str) -> None:
        ...


class ImportSourceRepository(Protocol):
    def get(self, import_id: UUID) -> ImportSource | None:
        ...

    def find_by_content_hash(self, content_hash: str) -> ImportSource | None:
        ...

    def find_by_content_hash_and_name(
        self, content_hash: str, file_name: str
    ) -> ImportSource | None:
        ...

    def find_imported_by_content_hash(self, content_hash: str) -> ImportSource | None:
        ...

    def list_recent(self, limit: int = 100) -> list[ImportSource]:
        ...

    def save(self, source: ImportSource) -> ImportSource:
        ...

    def delete(self, import_id: UUID) -> bool:
        ...

    def count_with_storage_key(self, storage_key: str) -> int:
        ...
