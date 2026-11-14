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
        account_holdings = {
            account.id: self._repository.list_holdings(account_id=account.id)
            for account in accounts
            if is_investment_account(account.account_type)
        }
        quote_holdings = list(investment_holdings)
        seen_holding_ids = {holding.id for holding in quote_holdings}
        for holdings in account_holdings.values():
            for holding in holdings:
                if holding.id not in seen_holding_ids:
                    quote_holdings.append(holding)
                    seen_holding_ids.add(holding.id)
        previous_values = self._repository.previous_holding_values(
            quote_holdings,
            exclude_same_day=True,
        )
        quotes = self._daily_gain._fetch_quotes(quote_holdings)  # noqa: SLF001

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
                scoped_holdings = account_holdings.get(account.id, [])
                scoped_previous_values = self._repository.previous_holding_values(
                    scoped_holdings,
                    exclude_same_day=True,
                )
                daily_summaries[account_key] = self._daily_gain.summarize(
                    scoped_holdings,
                    account_id=account.id,
                    quotes=quotes,
                    previous_values=scoped_previous_values,
                )
            else:
                daily_summaries[account_key] = self._daily_gain.summarize(
                    [],
                    account_id=account.id,
                    quotes=quotes,
                )

        return snapshots, daily_summaries
