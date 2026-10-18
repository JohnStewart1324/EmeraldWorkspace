"""Add checking statement reconciliation records.

Revision ID: 20260619_0003
Revises: 20260619_0002
Create Date: 2026-06-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20260619_0003"
down_revision: str | None = "20260619_0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "checking_statements",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("account_id", sa.UUID(), nullable=False),
        sa.Column("provider", sa.String(length=64), nullable=False),
        sa.Column("source_file_name", sa.String(length=240), nullable=False),
        sa.Column("period_start", sa.Date(), nullable=False),
        sa.Column("period_end", sa.Date(), nullable=False),
        sa.Column("beginning_balance", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("ending_balance", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("transaction_count", sa.Integer(), nullable=False),
        sa.Column("transaction_net", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "account_id",
            "source_file_name",
            name="uq_checking_statements_account_file",
        ),
    )
    op.create_index("ix_checking_statements_provider", "checking_statements", ["provider"])
    op.create_index("ix_checking_statements_period_start", "checking_statements", ["period_start"])
    op.create_index("ix_checking_statements_period_end", "checking_statements", ["period_end"])


def downgrade() -> None:
    op.drop_index("ix_checking_statements_period_end", table_name="checking_statements")
    op.drop_index("ix_checking_statements_period_start", table_name="checking_statements")
    op.drop_index("ix_checking_statements_provider", table_name="checking_statements")
    op.drop_table("checking_statements")
