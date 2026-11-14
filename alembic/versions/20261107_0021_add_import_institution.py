"""Persist the institution selected for an uploaded import."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261107_0021"
down_revision: str | None = "20261106_0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column(
        "import_files",
        sa.Column("institution_name", sa.String(length=160), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("import_files", "institution_name")
