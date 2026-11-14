"""Normalize stored account types to their underscore form.

Plaid subtypes such as "credit card" and "money market" were stored with a
space, so they did not match CASH_ACCOUNT_TYPES ("credit_card",
"money_market"). A credit card was then treated as an investment account and
its available credit appeared in investment totals and the value chart.
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "20261114_0024"
down_revision: str | None = "20261109_0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | None = None


def _normalize(value: str) -> str:
    return "_".join(value.strip().lower().replace("-", " ").split())


def upgrade() -> None:
    connection = op.get_bind()
    accounts = sa.table("accounts", sa.column("id", sa.Uuid()), sa.column("account_type", sa.String()))
    for account_id, account_type in connection.execute(sa.select(accounts.c.id, accounts.c.account_type)).all():
        normalized = _normalize(account_type or "")
        if normalized and normalized != account_type:
            connection.execute(
                accounts.update().where(accounts.c.id == account_id).values(account_type=normalized)
            )


def downgrade() -> None:
    # The original spacing carried no meaning; normalized values are kept.
    pass
