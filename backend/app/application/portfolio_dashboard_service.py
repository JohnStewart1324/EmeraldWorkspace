from uuid import UUID

from app.application.daily_gain_service import DailyGainService
from app.application.portfolio_service import PortfolioQueryService
from app.domain.accounts.entities import BrokerageAccount, is_investment_account
from app.infrastructure.repositories import SQLAlchemyPortfolioReadRepository


class PortfolioDashboardService:
    def __init__(self, repository: SQLAlchemyPortfolioReadRepository) -> None:
        self._repository = repository
        self._query = PortfolioQueryService(repository)
        self._daily_gain = DailyGainService()

    def build_batch(
        self,
        accounts: list[BrokerageAccount],
    ) -> tuple[dict[str, object], dict[str, object]]:
        investment_holdings = self._repository.list_holdings(account_id=None)
        previous_values = self._repository.previous_holding_values(investment_holdings)
        quotes = self._daily_gain._fetch_quotes(  # noqa: SLF001
            investment_holdings,
            previous_values=previous_values,
        )

        snapshots: dict[str, object] = {}
        daily_summaries: dict[str, object] = {}

        snapshots["all"] = self._query.get_dashboard(account_id=None)
        daily_summaries["all"] = self._daily_gain.summarize(
            investment_holdings,
            account_id=None,
            quotes=quotes,
            previous_values=previous_values,
        )

        for account in accounts:
            account_key = str(account.id)
            snapshots[account_key] = self._query.get_dashboard(account_id=UUID(account_key))
            if is_investment_account(account.account_type):
                daily_summaries[account_key] = self._daily_gain.summarize(
                    investment_holdings,
                    account_id=account.id,
                    quotes=quotes,
                    previous_values=previous_values,
                )
            else:
                daily_summaries[account_key] = self._daily_gain.summarize(
                    [],
                    account_id=account.id,
                    quotes=quotes,
                )

        return snapshots, daily_summaries
