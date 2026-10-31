"""Persist durable object-storage keys for imported source files."""

from alembic import op
import sqlalchemy as sa

revision = "20261019_0007"
down_revision = "20261018_0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("import_files") as batch:
        batch.add_column(sa.Column("storage_key", sa.String(length=1024), nullable=True))
        batch.create_index("ix_import_files_storage_key", ["storage_key"])


def downgrade() -> None:
    with op.batch_alter_table("import_files") as batch:
        batch.drop_index("ix_import_files_storage_key")
        batch.drop_column("storage_key")
