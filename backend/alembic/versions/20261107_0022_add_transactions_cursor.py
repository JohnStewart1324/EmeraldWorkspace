"""Persist the Plaid Transactions Sync cursor per connection."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261107_0022"
down_revision: str | None = "20261107_0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column(
        "integration_connections",
        sa.Column("transactions_cursor", sa.Text(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("integration_connections", "transactions_cursor")
