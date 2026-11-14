"""Store provider liability details on linked accounts."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261106_0018"
down_revision: str | None = "20261106_0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column("accounts", sa.Column("liability_details", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("accounts", "liability_details")
