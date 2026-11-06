from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field

from app.application.integration_service import AuthorizationResult, SyncSummary
from app.application.ports import LinkToken
from app.domain.accounts.entities import BrokerageAccount
from app.domain.common import Money
from app.domain.portfolio.entities import (
    AllocationSlice,
    Holding,
    InvestmentTransaction,
    PerformancePoint,
    PortfolioSnapshot,
)


def _float(value: Decimal) -> float:
    return float(value.quantize(Decimal("0.01")))


class MoneyResponse(BaseModel):
    amount: float
    currency: str

    @classmethod
    def from_domain(cls, value: Money) -> "MoneyResponse":
        return cls(amount=value.as_float(), currency=value.currency)


class AccountResponse(BaseModel):
    id: UUID
    name: str
    account_type: str
    institution_name: str
    currency: str
    provider: str
    mask: str | None
    updated_at: datetime
    balance_current: MoneyResponse

    @classmethod
    def from_domain(cls, account: BrokerageAccount) -> "AccountResponse":
        return cls(
            id=account.id,
            name=account.name,
            account_type=account.account_type,
            institution_name=account.institution_name,
            currency=account.currency,
            provider=account.provider,
            mask=account.mask,
            updated_at=account.updated_at,
            balance_current=MoneyResponse.from_domain(Money(account.balance_current, account.currency)),
        )


class HoldingResponse(BaseModel):
    id: UUID
    account_id: UUID
    account_name: str
    symbol: str
    security_name: str
    security_type: str
    quantity: float
    cost_basis: MoneyResponse
    market_value: MoneyResponse
    price: MoneyResponse
    unrealized_gain_loss: MoneyResponse
    unrealized_gain_loss_percent: float
    daily_gain_loss: MoneyResponse
    daily_gain_loss_percent: float
    as_of: datetime

    @classmethod
    def from_domain(
        cls,
        holding: Holding,
        daily_gain: Money | None = None,
        daily_gain_percent: Decimal | None = None,
    ) -> "HoldingResponse":
        resolved_daily_gain = daily_gain or Money.usd("0")
        resolved_daily_gain_percent = daily_gain_percent or Decimal("0")
        return cls(
            id=holding.id,
            account_id=holding.account_id,
            account_name=holding.account_name,
            symbol=holding.security.symbol,
            security_name=holding.security.name,
            security_type=holding.security.security_type,
            quantity=float(holding.quantity),
            cost_basis=MoneyResponse.from_domain(holding.cost_basis),
            market_value=MoneyResponse.from_domain(holding.market_value),
            price=MoneyResponse.from_domain(holding.price),
            unrealized_gain_loss=MoneyResponse.from_domain(holding.unrealized_gain_loss),
            unrealized_gain_loss_percent=_float(holding.unrealized_gain_loss_percent),
            daily_gain_loss=MoneyResponse.from_domain(resolved_daily_gain),
            daily_gain_loss_percent=_float(resolved_daily_gain_percent),
            as_of=holding.as_of,
        )


class AllocationResponse(BaseModel):
    label: str
    value: MoneyResponse
    percent: float

    @classmethod
    def from_domain(cls, allocation: AllocationSlice) -> "AllocationResponse":
        return cls(
            label=allocation.label,
            value=MoneyResponse.from_domain(allocation.value),
            percent=_float(allocation.percent),
        )


class PerformancePointResponse(BaseModel):
    date: date
    value: MoneyResponse
    investments: MoneyResponse
    checking: MoneyResponse

    @classmethod
    def from_domain(cls, point: PerformancePoint) -> "PerformancePointResponse":
        return cls(
            date=point.date,
            value=MoneyResponse.from_domain(point.value),
            investments=MoneyResponse.from_domain(point.investments),
            checking=MoneyResponse.from_domain(point.checking),
        )


class AccountDailyGainResponse(BaseModel):
    account_id: UUID
    account_name: str
    daily_gain_loss: MoneyResponse
    daily_gain_loss_percent: float


class PortfolioDashboardResponse(BaseModel):
    total_market_value: MoneyResponse
    total_cost_basis: MoneyResponse
    total_unrealized_gain_loss: MoneyResponse
    total_unrealized_gain_loss_percent: float
    total_daily_gain_loss: MoneyResponse
    total_daily_gain_loss_percent: float
    cash_value: MoneyResponse
    holdings: list[HoldingResponse]
    allocation: list[AllocationResponse]
    performance: list[PerformancePointResponse]
    account_daily_gains: list[AccountDailyGainResponse]
    last_updated_at: datetime | None
    data_source: str = Field(description="import or database")
    accounts: list[AccountResponse] = Field(default_factory=list)

    @classmethod
    def from_domain(
        cls,
        snapshot: PortfolioSnapshot,
        data_source: str,
        accounts: list[AccountResponse] | None = None,
        daily_gain_summary=None,
    ) -> "PortfolioDashboardResponse":
        holding_gains = daily_gain_summary.holding_gains if daily_gain_summary else {}
        return cls(
            total_market_value=MoneyResponse.from_domain(snapshot.total_market_value),
            total_cost_basis=MoneyResponse.from_domain(snapshot.total_cost_basis),
            total_unrealized_gain_loss=MoneyResponse.from_domain(
                snapshot.total_unrealized_gain_loss
            ),
            total_unrealized_gain_loss_percent=_float(snapshot.total_unrealized_gain_loss_percent),
            total_daily_gain_loss=MoneyResponse.from_domain(
                daily_gain_summary.total if daily_gain_summary else Money.usd("0")
            ),
            total_daily_gain_loss_percent=_float(
                daily_gain_summary.total_percent if daily_gain_summary else Decimal("0")
            ),
            cash_value=MoneyResponse.from_domain(snapshot.cash_value),
            holdings=[
                HoldingResponse.from_domain(
                    holding,
                    daily_gain=holding_gains[holding.id].amount
                    if holding.id in holding_gains
                    else None,
                    daily_gain_percent=(
                        holding_gains[holding.id].percent if holding.id in holding_gains else None
                    ),
                )
                for holding in snapshot.holdings
            ],
            allocation=[
                AllocationResponse.from_domain(allocation) for allocation in snapshot.allocation
            ],
            performance=[
                PerformancePointResponse.from_domain(point) for point in snapshot.performance
            ],
            account_daily_gains=[
                AccountDailyGainResponse(
                    account_id=account_gain.account_id,
                    account_name=account_gain.account_name,
                    daily_gain_loss=MoneyResponse.from_domain(account_gain.amount),
                    daily_gain_loss_percent=_float(account_gain.percent),
                )
                for account_gain in (daily_gain_summary.by_account if daily_gain_summary else ())
            ],
            last_updated_at=snapshot.last_updated_at,
            data_source=data_source,
            accounts=accounts or [],
        )


class PortfolioDashboardBatchResponse(BaseModel):
    data_source: str
    accounts: list[AccountResponse]
    dashboards: dict[str, PortfolioDashboardResponse]


class PortfolioAIAnalysisRequest(BaseModel):
    account_id: UUID | None = None


class PortfolioAIAnalysisResponse(BaseModel):
    headline: str
    summary: str
    highlights: list[str]
    watchouts: list[str]
    next_steps: list[str]
    disclaimer: str
    generated_at: datetime
    data_as_of: datetime | None
    free_breakdown_used: bool = True


class PortfolioAIChatRequest(BaseModel):
    account_id: UUID | None = None
    message: str = Field(min_length=1, max_length=1200)


class PortfolioAIChatResponse(BaseModel):
    reply: str
    visuals: list[dict]
    disclaimer: str
    free_chat_prompts_used: int
    free_chat_prompts_remaining: int
    chat_prompts_used_today: int = 0
    chat_prompts_remaining_today: int | None = None
    chat_daily_limit: int | None = None


class TransactionResponse(BaseModel):
    id: UUID
    account_name: str
    symbol: str | None
    transaction_type: str
    category: str | None
    trade_date: date
    settle_date: date | None
    quantity: float | None
    price: MoneyResponse | None
    amount: MoneyResponse
    fees: MoneyResponse
    description: str

    @classmethod
    def from_domain(cls, transaction: InvestmentTransaction) -> "TransactionResponse":
        return cls(
            id=transaction.id,
            account_name=transaction.account_name,
            symbol=transaction.security.symbol if transaction.security else None,
            transaction_type=transaction.transaction_type,
            category=transaction.category,
            trade_date=transaction.trade_date,
            settle_date=transaction.settle_date,
            quantity=float(transaction.quantity) if transaction.quantity is not None else None,
            price=MoneyResponse.from_domain(transaction.price) if transaction.price else None,
            amount=MoneyResponse.from_domain(transaction.amount),
            fees=MoneyResponse.from_domain(transaction.fees),
            description=transaction.description,
        )


class TransactionCategoryUpdateRequest(BaseModel):
    category: str = Field(min_length=1, max_length=80, pattern=r"^[a-z_]+$")


class TransactionCategoryUpdateResponse(BaseModel):
    merchant: str
    category: str
    updated_transactions: int


class LinkTokenRequest(BaseModel):
    client_user_id: str = "local-user"


class LinkTokenResponse(BaseModel):
    link_token: str
    expiration: datetime | None

    @classmethod
    def from_domain(cls, token: LinkToken) -> "LinkTokenResponse":
        return cls(link_token=token.token, expiration=token.expiration)


class PublicTokenExchangeRequest(BaseModel):
    public_token: str = Field(min_length=1, max_length=256)
    institution_name: str | None = Field(default=None, max_length=160)


class AuthorizationResponse(BaseModel):
    connection_id: str
    institution_name: str
    status: str

    @classmethod
    def from_domain(cls, result: AuthorizationResult) -> "AuthorizationResponse":
        return cls(
            connection_id=result.connection_id,
            institution_name=result.institution_name,
            status=result.status,
        )


class SyncSummaryResponse(BaseModel):
    accounts: int
    securities: int
    holdings: int
    transactions: int

    @classmethod
    def from_domain(cls, summary: SyncSummary) -> "SyncSummaryResponse":
        return cls(
            accounts=summary.accounts,
            securities=summary.securities,
            holdings=summary.holdings,
            transactions=summary.transactions,
        )


class IntegrationSettingsResponse(BaseModel):
    app_secret_key_set: bool
    plaid_client_id: str
    plaid_secret_set: bool
    plaid_env: str
    plaid_products: list[str]
    plaid_country_codes: list[str]
    plaid_configured: bool


class IntegrationSettingsUpdateRequest(BaseModel):
    app_secret_key: str | None = None
    plaid_client_id: str | None = None
    plaid_secret: str | None = None
    plaid_env: str | None = None
    plaid_products: list[str] | None = None
    plaid_country_codes: list[str] | None = None


class CsvImportFileResponse(BaseModel):
    file_name: str
    kind: str
    accounts: int
    securities: int
    holdings: int
    transactions: int
    imported_at: datetime | None = None


class CsvDirectorySettingsResponse(BaseModel):
    directory_path: str | None


class CsvDirectorySettingsUpdateRequest(BaseModel):
    directory_path: str


class ImportInboxItemResponse(BaseModel):
    id: UUID
    file_name: str
    file_path: str
    size_bytes: int
    modified_at: datetime
    status: str
    message: str | None
    kind: str | None
    accounts: int
    holdings: int
    transactions: int
    discovered_at: datetime
    imported_at: datetime | None


class ImportInboxResponse(BaseModel):
    watching: bool
    directory_path: str
    items: list[ImportInboxItemResponse]


class ImportDataClearResponse(BaseModel):
    accounts: int
    securities: int
    holdings: int
    transactions: int


class DataExportResponse(BaseModel):
    download_url: str
    expires_at: datetime
    expires_in_seconds: int
    source_files_included: int


class CsvBatchImportResponse(BaseModel):
    files_processed: int
    accounts: int
    securities: int
    holdings: int
    transactions: int
    files: list[CsvImportFileResponse]

    @classmethod
    def from_domain(cls, summary) -> "CsvBatchImportResponse":
        return cls(
            files_processed=summary.files_processed,
            accounts=summary.accounts,
            securities=summary.securities,
            holdings=summary.holdings,
            transactions=summary.transactions,
            files=[
                CsvImportFileResponse(
                    file_name=file.file_name,
                    kind=file.kind.value,
                    accounts=file.accounts,
                    securities=file.securities,
                    holdings=file.holdings,
                    transactions=file.transactions,
                    imported_at=file.imported_at,
                )
                for file in summary.files
            ],
        )


class ActivityMonthResponse(BaseModel):
    id: str
    label: str
    start_date: date
    end_date: date

    @classmethod
    def from_domain(cls, month) -> "ActivityMonthResponse":
        return cls(
            id=month.id,
            label=month.label,
            start_date=month.start_date,
            end_date=month.end_date,
        )


class CheckingStatementResponse(BaseModel):
    id: UUID
    account_id: UUID
    source_file_name: str
    period_start: date
    period_end: date
    beginning_balance: float
    ending_balance: float
    transaction_count: int
    transaction_net: float
    balance_change: float
    net_spending: float
    reconciled: bool

    @classmethod
    def from_domain(cls, statement) -> "CheckingStatementResponse":
        balance_change = statement.balance_change.amount
        transaction_net = statement.transaction_net.amount
        return cls(
            id=statement.id,
            account_id=statement.account_id,
            source_file_name=statement.source_file_name,
            period_start=statement.period_start,
            period_end=statement.period_end,
            beginning_balance=float(statement.beginning_balance.amount),
            ending_balance=float(statement.ending_balance.amount),
            transaction_count=statement.transaction_count,
            transaction_net=float(transaction_net),
            balance_change=float(balance_change),
            net_spending=float(statement.net_spending.amount),
            reconciled=balance_change == transaction_net,
        )


class PortfolioReportEmailRequest(BaseModel):
    subject: str = Field(min_length=1, max_length=200)
    html_body: str = Field(min_length=1, max_length=200_000)
    text_body: str = Field(min_length=1, max_length=50_000)


class PortfolioReportEmailResponse(BaseModel):
    delivered_to: str
    message_id: str


class MarketHistoryPointResponse(BaseModel):
    date: date
    close: float


class SecurityMarketResponse(BaseModel):
    symbol: str
    name: str | None
    currency: str
    current_price: float
    previous_close: float
    change: float
    change_percent: float
    history: list[MarketHistoryPointResponse]

    @classmethod
    def from_snapshot(cls, snapshot) -> "SecurityMarketResponse":
        return cls(
            symbol=snapshot.symbol,
            name=snapshot.name,
            currency=snapshot.currency,
            current_price=float(snapshot.current_price),
            previous_close=float(snapshot.previous_close),
            change=float(snapshot.change),
            change_percent=float(snapshot.change_percent.quantize(Decimal("0.01"))),
            history=[
                MarketHistoryPointResponse(date=point.date, close=float(point.close))
                for point in snapshot.history
            ],
        )
