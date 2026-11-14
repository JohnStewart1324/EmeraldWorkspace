from uuid import UUID

from app.domain.portfolio.entities import PortfolioSnapshot
from app.domain.portfolio.repositories import PortfolioReadRepository


class PortfolioQueryService:
    def __init__(self, repository: PortfolioReadRepository) -> None:
        self._repository = repository

    def get_dashboard(self, account_id: UUID | None = None) -> PortfolioSnapshot:
        return self._repository.get_snapshot(account_id=account_id)
