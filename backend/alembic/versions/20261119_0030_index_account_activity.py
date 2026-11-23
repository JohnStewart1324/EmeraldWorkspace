"""Index transactions and holdings by account, so opening one account stays fast as data grows."""

from collections.abc import Sequence

from alembic import op


revision: str = "20261119_0030"
down_revision: str | None = "20261118_0029"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.create_index(
        "ix_investment_transactions_owner_account_date",
        "investment_transactions",
        ["owner_id", "account_id", "trade_date"],
    )
    op.create_index("ix_holdings_account_id", "holdings", ["account_id"])
    op.create_index("ix_checking_statements_account_id", "checking_statements", ["account_id"])


def downgrade() -> None:
    op.drop_index("ix_checking_statements_account_id", table_name="checking_statements")
    op.drop_index("ix_holdings_account_id", table_name="holdings")
    op.drop_index("ix_investment_transactions_owner_account_date", table_name="investment_transactions")
