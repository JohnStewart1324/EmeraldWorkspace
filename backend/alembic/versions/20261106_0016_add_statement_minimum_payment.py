"""Store the minimum payment extracted from imported statements."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261106_0016"
down_revision: str | None = "20261106_0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column(
        "checking_statements",
        sa.Column("minimum_payment", sa.Numeric(precision=18, scale=4), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("checking_statements", "minimum_payment")
