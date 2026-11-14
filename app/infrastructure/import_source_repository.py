from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from app.domain.imports.entities import ImportSource, ImportStatus
from app.infrastructure.models import ImportFileModel


class SQLAlchemyImportSourceRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def get(self, import_id: UUID) -> ImportSource | None:
        row = self._session.get(ImportFileModel, import_id)
        return self._to_domain(row) if row else None

    def find_by_content_hash(self, content_hash: str) -> ImportSource | None:
        row = self._session.scalar(
            select(ImportFileModel)
            .where(ImportFileModel.content_hash == content_hash)
            .order_by(desc(ImportFileModel.discovered_at))
        )
        return self._to_domain(row) if row else None

    def find_by_content_hash_and_name(
        self, content_hash: str, file_name: str
    ) -> ImportSource | None:
        row = self._session.scalar(
            select(ImportFileModel).where(
                ImportFileModel.content_hash == content_hash,
                ImportFileModel.file_name == file_name,
            )
        )
        return self._to_domain(row) if row else None

    def find_imported_by_content_hash(self, content_hash: str) -> ImportSource | None:
        row = self._session.scalar(
            select(ImportFileModel).where(
                ImportFileModel.content_hash == content_hash,
                ImportFileModel.status == ImportStatus.IMPORTED.value,
            )
        )
        return self._to_domain(row) if row else None

    def list_recent(self, limit: int = 100) -> list[ImportSource]:
        rows = self._session.scalars(
            select(ImportFileModel).order_by(desc(ImportFileModel.discovered_at)).limit(limit)
        ).all()
        return [self._to_domain(row) for row in rows]

    def save(self, source: ImportSource) -> ImportSource:
        row = self._session.get(ImportFileModel, source.id) if source.id else None
        if row is None:
            row = ImportFileModel(id=source.id or uuid4())
            self._session.add(row)
        row.file_name = source.file_name
        # Keep unique (owner_id, file_path, content_hash) stable per library row.
        row.file_path = f"{source.storage_key}/{source.file_name}"
        row.storage_key = source.storage_key
        row.content_hash = source.content_hash
        row.size_bytes = source.size_bytes
        row.modified_at = source.modified_at
        row.status = source.status.value
        row.message = source.message
        row.kind = source.kind
        row.institution_name = source.institution_name
        row.accounts = source.accounts
        row.holdings = source.holdings
        row.transactions = source.transactions
        row.discovered_at = source.discovered_at
        row.imported_at = source.imported_at
        self._session.commit()
        self._session.refresh(row)
        return self._to_domain(row)

    def delete(self, import_id: UUID) -> bool:
        row = self._session.get(ImportFileModel, import_id)
        if row is None:
            return False
        self._session.delete(row)
        self._session.commit()
        return True

    def count_with_storage_key(self, storage_key: str) -> int:
        return int(
            self._session.scalar(
                select(func.count())
                .select_from(ImportFileModel)
                .where(ImportFileModel.storage_key == storage_key)
            )
            or 0
        )

    def _to_domain(self, row: ImportFileModel) -> ImportSource:
        return ImportSource(
            id=row.id,
            owner_id=row.owner_id,
            file_name=row.file_name,
            content_hash=row.content_hash,
            size_bytes=row.size_bytes,
            storage_key=row.storage_key or row.file_path,
            status=ImportStatus(row.status),
            modified_at=row.modified_at,
            discovered_at=row.discovered_at,
            message=row.message,
            kind=row.kind,
            institution_name=row.institution_name,
            accounts=row.accounts,
            holdings=row.holdings,
            transactions=row.transactions,
            imported_at=row.imported_at,
        )


def new_import_source(
    *,
    owner_id: str,
    file_name: str,
    content_hash: str,
    size_bytes: int,
    storage_key: str,
    modified_at: datetime | None = None,
) -> ImportSource:
    now = datetime.now(UTC)
    return ImportSource(
        id=uuid4(),
        owner_id=owner_id,
        file_name=file_name,
        content_hash=content_hash,
        size_bytes=size_bytes,
        storage_key=storage_key,
        status=ImportStatus.DETECTED,
        modified_at=modified_at or now,
        discovered_at=now,
    )
