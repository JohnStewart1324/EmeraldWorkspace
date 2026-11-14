"""Persist user-selected recurring payment classifications."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = "20261106_0020"
down_revision: str | None = "20261106_0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "recurring_payment_preferences",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.String(length=128), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("stream_key", sa.String(length=255), nullable=False),
        sa.Column("category", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner_id", "account_id", "stream_key", name="uq_recurring_payment_preference"),
    )
    op.create_index(
        "ix_recurring_payment_preferences_owner_id",
        "recurring_payment_preferences",
        ["owner_id"],
    )
    op.create_index(
        "ix_recurring_payment_preferences_account_id",
        "recurring_payment_preferences",
        ["account_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_recurring_payment_preferences_account_id", table_name="recurring_payment_preferences")
    op.drop_index("ix_recurring_payment_preferences_owner_id", table_name="recurring_payment_preferences")
    op.drop_table("recurring_payment_preferences")
