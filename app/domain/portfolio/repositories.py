from datetime import date
from typing import Protocol
from uuid import UUID

from app.domain.portfolio.entities import Holding, InvestmentTransaction, PortfolioSnapshot


class PortfolioReadRepository(Protocol):
    def get_snapshot(self, account_id: UUID | None = None) -> PortfolioSnapshot:
        ...

    def list_holdings(self, account_id: UUID | None = None) -> list[Holding]:
        ...

    def list_transactions(
        self,
        account_id: UUID | None = None,
        start_date: date | None = None,
        end_date: date | None = None,
        limit: int = 5000,
    ) -> list[InvestmentTransaction]:
        ...
