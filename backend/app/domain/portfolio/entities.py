from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from app.domain.common import Money

_CASH_SYMBOLS = frozenset({
    "SPAXX",
    "FDRXX",
    "FCASH",
    "CORE",
    "CASH",
    "VMFXX",
    "SPRXX",
    "VMMXX",
    "FZDXX",
})


def is_cash_equivalent(security: "Security") -> bool:
    symbol = security.symbol.rstrip("*").upper()
    security_type = security.security_type.strip().lower().replace("-", "_")
    return symbol in _CASH_SYMBOLS or security_type in ("cash", "money_market")


@dataclass(frozen=True)
class Security:
    id: UUID
    symbol: str
    name: str
    security_type: str
    currency: str
    cusip: str | None = None
    isin: str | None = None


@dataclass(frozen=True)
class Holding:
    id: UUID
    account_id: UUID
    account_name: str
    security: Security
    quantity: Decimal
    cost_basis: Money
    market_value: Money
    price: Money
    as_of: datetime
    imported_daily_gain_loss: Money | None = None
    imported_daily_gain_loss_percent: Decimal | None = None
    provider: str = ""

    @property
    def unrealized_gain_loss(self) -> Money:
        if is_cash_equivalent(self.security):
            return Money(Decimal("0"), self.market_value.currency)
        return Money(
            self.market_value.amount - self.cost_basis.amount,
            self.market_value.currency,
        ).rounded()

    @property
    def unrealized_gain_loss_percent(self) -> Decimal:
        if is_cash_equivalent(self.security) or self.cost_basis.amount == 0:
            return Decimal("0")
        return (self.unrealized_gain_loss.amount / self.cost_basis.amount) * Decimal("100")


@dataclass(frozen=True)
class InvestmentTransaction:
    id: UUID
    account_id: UUID
    account_name: str
    security: Security | None
    transaction_type: str
    category: str | None
    trade_date: date
    settle_date: date | None
    quantity: Decimal | None
    price: Money | None
    amount: Money
    fees: Money
    description: str


@dataclass(frozen=True)
class AllocationSlice:
    label: str
    value: Money
    percent: Decimal


@dataclass(frozen=True)
class PerformancePoint:
    date: date
    value: Money
    investments: Money | None
    checking: Money | None
    savings: Money | None = None


@dataclass(frozen=True)
class PortfolioSnapshot:
    total_market_value: Money
    total_cost_basis: Money
    total_unrealized_gain_loss: Money
    total_unrealized_gain_loss_percent: Decimal
    cash_value: Money
    holdings: list[Holding]
    allocation: list[AllocationSlice]
    performance: list[PerformancePoint]
    last_updated_at: datetime | None
    # Dividend/interest income per month, oldest first (investment accounts).
    monthly_income: tuple = ()


@dataclass(frozen=True)
class CheckingStatement:
    id: UUID
    account_id: UUID
    source_file_name: str
    period_start: date
    period_end: date
    beginning_balance: Money
    ending_balance: Money
    transaction_count: int
    transaction_net: Money
    minimum_payment: Money | None = None

    @property
    def balance_change(self) -> Money:
        return Money(self.ending_balance.amount - self.beginning_balance.amount).rounded()

    @property
    def net_spending(self) -> Money:
        return Money(self.beginning_balance.amount - self.ending_balance.amount).rounded()
