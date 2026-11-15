"""Append-only log of user consent decisions."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261115_0026"
down_revision: str | None = "20261115_0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "consent_records",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.String(length=128), nullable=False),
        sa.Column("consent_type", sa.String(length=40), nullable=False),
        sa.Column("version", sa.String(length=40), nullable=False),
        sa.Column("action", sa.String(length=16), nullable=False),
        sa.Column("source", sa.String(length=40), nullable=False),
        sa.Column("institution_name", sa.String(length=160), nullable=True),
        sa.Column("connection_ref", sa.String(length=64), nullable=True),
        sa.Column("user_agent", sa.String(length=256), nullable=True),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_consent_records_owner_id", "consent_records", ["owner_id"])


def downgrade() -> None:
    op.drop_index("ix_consent_records_owner_id", table_name="consent_records")
    op.drop_table("consent_records")
