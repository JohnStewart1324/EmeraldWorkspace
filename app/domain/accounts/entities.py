from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

CASH_ACCOUNT_TYPES = frozenset({
    "checking", "savings", "credit", "credit_card", "money_market",
    "mortgage", "student_loan", "auto_loan", "commercial_loan", "consumer_loan",
    "home_equity_loan", "line_of_credit", "commercial_line_of_credit", "home_equity",
})


def normalize_account_type(account_type: str) -> str:
    """Canonical account type: lowercase words joined by underscores.

    Plaid reports subtypes such as "credit card" and "money market" with
    spaces; every comparison against CASH_ACCOUNT_TYPES needs the
    underscore form.
    """
    return "_".join(account_type.strip().lower().replace("-", " ").split())


def is_investment_account(account_type: str) -> bool:
    return normalize_account_type(account_type) not in CASH_ACCOUNT_TYPES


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
    credit_limit: Decimal | None = None
    liability_details: dict[str, Any] | None = None
