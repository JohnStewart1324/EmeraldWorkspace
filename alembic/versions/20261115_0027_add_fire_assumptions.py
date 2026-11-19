"""Store FIRE planner assumptions per user so they sync across devices."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261115_0027"
down_revision: str | None = "20261115_0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "fire_assumptions",
        sa.Column("owner_id", sa.String(length=128), nullable=False),
        sa.Column("assumptions", sa.JSON(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("owner_id"),
    )


def downgrade() -> None:
    op.drop_table("fire_assumptions")
