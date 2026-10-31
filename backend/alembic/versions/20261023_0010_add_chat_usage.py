"""Track free Emerald AI chat prompts per owner."""

from alembic import op
import sqlalchemy as sa

revision = "20261023_0010"
down_revision = "20261022_0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "portfolio_ai_usage",
        sa.Column("free_chat_prompts_used", sa.Integer(), nullable=False, server_default="0"),
    )
    op.alter_column("portfolio_ai_usage", "free_chat_prompts_used", server_default=None)


def downgrade() -> None:
    op.drop_column("portfolio_ai_usage", "free_chat_prompts_used")
