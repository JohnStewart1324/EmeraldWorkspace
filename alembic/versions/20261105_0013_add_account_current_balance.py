"""Store the current balance returned for linked cash accounts."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261105_0013"
down_revision: str | None = "20261102_0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "accounts",
        sa.Column("balance_current", sa.Numeric(precision=18, scale=4), nullable=False, server_default="0"),
    )
    op.alter_column("accounts", "balance_current", server_default=None)


def downgrade() -> None:
    op.drop_column("accounts", "balance_current")
