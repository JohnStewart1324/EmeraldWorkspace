"""Add transaction category.

Revision ID: 20260619_0002
Revises: 20260618_0001
Create Date: 2026-06-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20260619_0002"
down_revision: str | None = "20260618_0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "investment_transactions",
        sa.Column("category", sa.String(length=80), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("investment_transactions", "category")
