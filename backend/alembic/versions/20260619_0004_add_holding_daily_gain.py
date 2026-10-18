"""Add imported daily gain fields to holdings.

Revision ID: 20260619_0004
Revises: 20260619_0003
Create Date: 2026-06-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20260619_0004"
down_revision: str | None = "20260619_0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "holdings",
        sa.Column("daily_gain_loss", sa.Numeric(precision=18, scale=4), nullable=True),
    )
    op.add_column(
        "holdings",
        sa.Column("daily_gain_loss_percent", sa.Numeric(precision=18, scale=6), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("holdings", "daily_gain_loss_percent")
    op.drop_column("holdings", "daily_gain_loss")
