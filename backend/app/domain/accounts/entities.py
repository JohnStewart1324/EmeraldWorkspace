from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


def is_investment_account(account_type: str) -> bool:
    return account_type != "checking"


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
