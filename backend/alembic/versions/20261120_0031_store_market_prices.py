"""Store security prices (daily closes and latest quotes) instead of fetching them on every page load."""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261120_0031"
down_revision: str | None = "20261119_0030"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_table(
        "market_daily_closes",
        sa.Column("symbol", sa.String(length=32), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("close", sa.Numeric(20, 6), nullable=False),
        sa.PrimaryKeyConstraint("symbol", "day"),
    )
    op.create_table(
        "market_history_coverage",
        sa.Column("symbol", sa.String(length=32), nullable=False),
        sa.Column("first_day", sa.Date(), nullable=False),
        sa.Column("last_day", sa.Date(), nullable=False),
        sa.Column("refreshed_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("symbol"),
    )
    op.create_table(
        "market_quotes",
        sa.Column("symbol", sa.String(length=32), nullable=False),
        sa.Column("daily_only", sa.Boolean(), nullable=False),
        sa.Column("current_price", sa.Numeric(20, 6), nullable=False),
        sa.Column("session", sa.Date(), nullable=False),
        sa.Column("prior_close", sa.Numeric(20, 6), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("symbol", "daily_only"),
    )
    op.create_index("ix_market_quotes_fetched_at", "market_quotes", ["fetched_at"])


def downgrade() -> None:
    op.drop_index("ix_market_quotes_fetched_at", table_name="market_quotes")
    op.drop_table("market_quotes")
    op.drop_table("market_history_coverage")
    op.drop_table("market_daily_closes")
