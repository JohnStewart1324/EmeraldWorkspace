"""Add import inbox file tracking.

Revision ID: 20261018_0005
Revises: 20260619_0004
Create Date: 2026-10-18
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261018_0005"
down_revision: str | None = "20260619_0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "import_files",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("file_path", sa.String(length=1024), nullable=False),
        sa.Column("file_name", sa.String(length=240), nullable=False),
        sa.Column("content_hash", sa.String(length=64), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("modified_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("kind", sa.String(length=64), nullable=True),
        sa.Column("accounts", sa.Integer(), nullable=False),
        sa.Column("holdings", sa.Integer(), nullable=False),
        sa.Column("transactions", sa.Integer(), nullable=False),
        sa.Column("discovered_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("imported_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("file_path", "content_hash", name="uq_import_files_path_hash"),
    )
    op.create_index("ix_import_files_content_hash", "import_files", ["content_hash"])
    op.create_index("ix_import_files_file_name", "import_files", ["file_name"])
    op.create_index("ix_import_files_status", "import_files", ["status"])


def downgrade() -> None:
    op.drop_index("ix_import_files_status", table_name="import_files")
    op.drop_index("ix_import_files_file_name", table_name="import_files")
    op.drop_index("ix_import_files_content_hash", table_name="import_files")
    op.drop_table("import_files")
