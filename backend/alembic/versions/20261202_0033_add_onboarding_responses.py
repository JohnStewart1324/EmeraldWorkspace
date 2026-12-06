"""Store each user's answers to the welcome questions shown after sign-up."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261202_0033"
down_revision: str | None = "20261130_0032"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "onboarding_responses",
        sa.Column("owner_id", sa.String(length=128), nullable=False),
        sa.Column("answers", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("owner_id"),
    )
    op.create_index("ix_onboarding_responses_updated_at", "onboarding_responses", ["updated_at"])


def downgrade() -> None:
    op.drop_index("ix_onboarding_responses_updated_at", table_name="onboarding_responses")
    op.drop_table("onboarding_responses")
