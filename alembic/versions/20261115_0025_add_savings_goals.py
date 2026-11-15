"""Store savings goals per user so they sync across devices."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261115_0025"
down_revision: str | None = "20261114_0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "savings_goals",
        sa.Column("owner_id", sa.String(length=128), nullable=False),
        sa.Column("goal_id", sa.String(length=80), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("target", sa.Numeric(14, 2), nullable=False),
        sa.Column("target_month", sa.String(length=7), nullable=True),
        sa.Column("monthly_plan", sa.Numeric(14, 2), nullable=True),
        sa.Column("contributions", sa.JSON(), nullable=False),
        sa.Column("created_on", sa.Date(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("owner_id", "goal_id"),
    )


def downgrade() -> None:
    op.drop_table("savings_goals")
