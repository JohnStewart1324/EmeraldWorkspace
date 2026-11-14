from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from uuid import UUID


class ImportStatus(StrEnum):
    DETECTED = "detected"
    IMPORTED = "imported"
    DUPLICATE = "duplicate"
    ERROR = "error"
    CLEARED = "cleared"


@dataclass
class ImportSource:
    """A persisted statement/export file owned by one user."""

    id: UUID
    owner_id: str
    file_name: str
    content_hash: str
    size_bytes: int
    storage_key: str
    status: ImportStatus
    modified_at: datetime
    discovered_at: datetime
    message: str | None = None
    kind: str | None = None
    institution_name: str | None = None
    accounts: int = 0
    holdings: int = 0
    transactions: int = 0
    imported_at: datetime | None = None

    def mark_imported(
        self,
        *,
        kind: str,
        accounts: int,
        holdings: int,
        transactions: int,
        imported_at: datetime,
    ) -> None:
        self.status = ImportStatus.IMPORTED
        self.kind = kind
        self.accounts = accounts
        self.holdings = holdings
        self.transactions = transactions
        self.imported_at = imported_at
        self.message = "Imported and saved to your account."

    def mark_duplicate(self, other_file_name: str) -> None:
        self.status = ImportStatus.DUPLICATE
        self.message = f"Same content as {other_file_name}; skipped."

    def mark_error(self, message: str) -> None:
        self.status = ImportStatus.ERROR
        self.message = message
