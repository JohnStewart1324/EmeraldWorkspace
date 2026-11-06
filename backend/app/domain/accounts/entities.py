from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from uuid import UUID

CASH_ACCOUNT_TYPES = frozenset({"checking", "savings", "credit", "credit_card", "money_market"})


def is_investment_account(account_type: str) -> bool:
    return account_type.lower() not in CASH_ACCOUNT_TYPES


@dataclass(frozen=True)
class BrokerageAccount:
    id: UUID
    name: str
    account_type: str
    institution_name: str
    currency: str
    provider: str
    provider_account_id: str | None
    mask: str | None
    updated_at: datetime
    balance_current: Decimal = Decimal("0")
