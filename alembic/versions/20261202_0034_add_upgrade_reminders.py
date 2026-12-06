"""Remember when each user was last emailed about reaching a plan limit, and opt-outs."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261202_0034"
down_revision: str | None = "20261202_0033"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "upgrade_reminders",
        sa.Column("owner_id", sa.String(length=128), nullable=False),
        sa.Column("last_sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("opted_out", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("owner_id"),
    )


def downgrade() -> None:
    op.drop_table("upgrade_reminders")
