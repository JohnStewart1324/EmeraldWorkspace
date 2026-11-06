"""Track the daily Pro Emerald AI chat allowance."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261105_0014"
down_revision: str | None = "20261105_0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("portfolio_ai_usage", sa.Column("chat_prompt_date", sa.Date(), nullable=True))
    op.add_column(
        "portfolio_ai_usage",
        sa.Column("chat_prompts_used_today", sa.Integer(), nullable=False, server_default="0"),
    )
    op.alter_column("portfolio_ai_usage", "chat_prompts_used_today", server_default=None)


def downgrade() -> None:
    op.drop_column("portfolio_ai_usage", "chat_prompts_used_today")
    op.drop_column("portfolio_ai_usage", "chat_prompt_date")
