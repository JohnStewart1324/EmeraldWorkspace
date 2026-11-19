"""Count monthly plan usage (statement imports, AI analyses) per user."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261118_0028"
down_revision: str | None = "20261115_0027"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "plan_usage",
        sa.Column("owner_id", sa.String(length=128), nullable=False),
        sa.Column("usage_key", sa.String(length=64), nullable=False),
        sa.Column("period", sa.String(length=7), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("owner_id", "usage_key", "period"),
    )


def downgrade() -> None:
    op.drop_table("plan_usage")
