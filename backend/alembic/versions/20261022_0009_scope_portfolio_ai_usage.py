"""Track the free Emerald AI breakdown independently per account."""

from alembic import op
import sqlalchemy as sa


revision = "20261022_0009"
down_revision = "20261019_0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "portfolio_ai_usage",
        sa.Column("scope_key", sa.String(length=128), nullable=True),
    )
    # Existing rows represent the prior all-portfolio entitlement and remain
    # preserved under the all scope while new account scopes are independent.
    op.execute(
        sa.text("UPDATE portfolio_ai_usage SET scope_key = 'all' WHERE scope_key IS NULL")
    )
    op.drop_constraint("portfolio_ai_usage_pkey", "portfolio_ai_usage", type_="primary")
    op.alter_column("portfolio_ai_usage", "scope_key", nullable=False)
    op.create_primary_key(
        "portfolio_ai_usage_pkey",
        "portfolio_ai_usage",
        ["owner_id", "scope_key"],
    )


def downgrade() -> None:
    op.drop_constraint("portfolio_ai_usage_pkey", "portfolio_ai_usage", type_="primary")
    op.create_primary_key("portfolio_ai_usage_pkey", "portfolio_ai_usage", ["owner_id"])
    op.drop_column("portfolio_ai_usage", "scope_key")
