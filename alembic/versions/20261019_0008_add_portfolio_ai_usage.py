"""Track the one-time free portfolio AI breakdown."""

from alembic import op
import sqlalchemy as sa

revision = "20261019_0008"
down_revision = "20261019_0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "portfolio_ai_usage",
        sa.Column("owner_id", sa.String(length=128), nullable=False),
        sa.Column("free_breakdown_used", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("owner_id"),
    )


def downgrade() -> None:
    op.drop_table("portfolio_ai_usage")
