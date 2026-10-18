from typing import Protocol

from app.domain.accounts.entities import BrokerageAccount


class AccountRepository(Protocol):
    def list_accounts(self) -> list[BrokerageAccount]:
        ...
