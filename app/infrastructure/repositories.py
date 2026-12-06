import calendar
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import Select, desc, func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.application.merchant_category_rules import merchant_fingerprint
from app.application.ports import (
    IntegrationRepository,
    InvestmentSyncResult,
    StoredConnection,
    SyncedHolding,
)
from app.application.transaction_categories import resolve_checking_category
from app.core.market_calendar import is_trading_day, previous_trading_day
from app.core.time import eastern_date
from app.domain.accounts.entities import CASH_ACCOUNT_TYPES, BrokerageAccount, is_investment_account
from app.domain.common import Money
from app.domain.portfolio.income import MonthlyIncome, income_amount, is_investment_income
from app.domain.portfolio.entities import (
    AllocationSlice,
    CheckingStatement,
    Holding,
    InvestmentTransaction,
    PerformancePoint,
    PortfolioSnapshot,
    Security,
    is_cash_equivalent,
)
from app.infrastructure.market_data.historical_valuation import BrokerageHistoryReconstructor
from app.infrastructure.plan_usage import check_new_accounts
from app.infrastructure.models import (
    AccountModel,
    CheckingStatementModel,
    HoldingModel,
    ImportFileModel,
    IntegrationConnectionModel,
    InvestmentTransactionModel,
    MerchantCategoryRuleModel,
    PlanUsageModel,
    PortfolioAIUsageModel,
    RecurringPaymentPreferenceModel,
    SavingsGoalModel,
    ConsentRecordModel,
    FireAssumptionsModel,
    OnboardingResponseModel,
    UpgradeReminderModel,
    SecurityModel,
    SubscriptionModel,
)


def _is_plaid_provider(provider: str) -> bool:
    normalized = provider.strip().lower()
    return normalized == "fidelity_access" or "plaid" in normalized


def _account_number_key(row: AccountModel) -> tuple[str, str] | None:
    mask = (row.mask or "").strip()
    if not mask:
        return None
    return row.account_type.lower(), mask


# Savings-type accounts plotted as their own history series.
_SAVINGS_TYPES = frozenset({"savings", "money_market"})
# Cash accounts included in the portfolio value history (not credit or loans).
_HISTORY_CASH_TYPES = frozenset({"checking"}) | _SAVINGS_TYPES


def _overview_account_ids(session: Session) -> list[UUID]:
    """Choose one overview record per masked account number, preferring Plaid.

    All source records remain available for account-level inspection. The
    overview uses every Plaid record first, then only manual records whose
    type/number is not already represented by Plaid.
    """
    rows = list(session.scalars(select(AccountModel).order_by(AccountModel.updated_at.desc())).all())
    plaid_rows = [row for row in rows if _is_plaid_provider(row.provider)]
    manual_rows = [row for row in rows if not _is_plaid_provider(row.provider)]
    # A Plaid relink/update can return a new provider account id for the same
    # real account. The mask + type is the stable local identity we have, so
    # expose one canonical row in the portfolio navigation instead of showing
    # both Items as separate accounts.
    selected_plaid: list[UUID] = []
    seen_plaid_keys: set[tuple[str, str]] = set()
    for row in plaid_rows:
        key = _account_number_key(row)
        if key is None:
            selected_plaid.append(row.id)
            continue
        if key in seen_plaid_keys:
            continue
        seen_plaid_keys.add(key)
        selected_plaid.append(row.id)
    plaid_keys = seen_plaid_keys
    seen_manual_keys: set[tuple[str, str]] = set()
    selected = selected_plaid
    for row in manual_rows:
        key = _account_number_key(row)
        if key is None:
            selected.append(row.id)
        elif key not in plaid_keys and key not in seen_manual_keys:
            selected.append(row.id)
            seen_manual_keys.add(key)
    return selected


def _normalize_allocation_symbol(symbol: str) -> str:
    return symbol.rstrip("*").upper()


def _build_allocation(
    holdings: list[Holding],
    total_market_value: Decimal,
) -> list[AllocationSlice]:
    totals_by_symbol: dict[str, Decimal] = {}
    for holding in holdings:
        symbol = _normalize_allocation_symbol(holding.security.symbol)
        totals_by_symbol[symbol] = (
            totals_by_symbol.get(symbol, Decimal("0")) + holding.market_value.amount
        )

    allocation: list[AllocationSlice] = []
    for symbol, amount in sorted(totals_by_symbol.items(), key=lambda item: item[1], reverse=True):
        if amount <= 0:
            continue
        allocation.append(
            AllocationSlice(
                label=symbol,
                value=Money(amount).rounded(),
                percent=Decimal("0")
                if not total_market_value
                else amount / total_market_value * Decimal("100"),
            )
        )
    return allocation


def _latest_holdings_subquery():
    return (
        select(
            HoldingModel.account_id.label("account_id"),
            func.max(HoldingModel.as_of).label("latest_as_of"),
        )
        .group_by(HoldingModel.account_id)
        .subquery()
    )


@dataclass(frozen=True)
class ActivityMonth:
    id: str
    label: str
    start_date: date
    end_date: date


class SQLAlchemyAccountRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def list_accounts(self) -> list[BrokerageAccount]:
        rows = self._session.scalars(select(AccountModel).order_by(AccountModel.name)).all()
        return [self._account_from_model(row) for row in rows]

    def delete_account(self, account_id: UUID) -> bool:
        row = self._session.scalar(select(AccountModel).where(AccountModel.id == account_id))
        if row is None:
            return False
        # Explicitly clear account-owned children before deleting the account.
        # The production RDS schema predates some of the newer ON DELETE
        # cascades, and Plaid checking accounts can have transactions,
        # statements, and merchant rules even when they have no holdings.
        for model in (
            HoldingModel,
            InvestmentTransactionModel,
            CheckingStatementModel,
            MerchantCategoryRuleModel,
            RecurringPaymentPreferenceModel,
        ):
            self._session.query(model).filter(model.account_id == account_id).delete(
                synchronize_session=False
            )
        self._session.delete(row)
        self._session.commit()
        return True

    def delete_owner_data(self) -> list[str]:
        """Delete user-owned portfolio/import data while retaining billing records.

        Billing records are retained separately for accounting and dispute handling.
        The returned storage keys are removed by the API layer after the database
        transaction succeeds.
        """
        owner_id = self._session.info["owner_id"]
        storage_keys = [
            key
            for key in self._session.scalars(
                select(ImportFileModel.storage_key).where(
                    ImportFileModel.owner_id == owner_id,
                    ImportFileModel.storage_key.is_not(None),
                )
            ).all()
            if key
        ]
        for model in (
            HoldingModel,
            InvestmentTransactionModel,
            CheckingStatementModel,
            MerchantCategoryRuleModel,
            RecurringPaymentPreferenceModel,
            AccountModel,
            SecurityModel,
            IntegrationConnectionModel,
            ImportFileModel,
            PortfolioAIUsageModel,
            PlanUsageModel,
            SavingsGoalModel,
            ConsentRecordModel,
            FireAssumptionsModel,
            OnboardingResponseModel,
            UpgradeReminderModel,
        ):
            self._session.query(model).filter(model.owner_id == owner_id).delete(
                synchronize_session=False
            )

        subscription = self._session.get(SubscriptionModel, owner_id)
        if subscription is not None:
            subscription.plan_id = "basic"
            subscription.status = "deleted"
            subscription.interval = None
            subscription.current_period_end = None
            subscription.cancel_at_period_end = False
        self._session.commit()
        return storage_keys

    def list_accounts_in_latest_snapshot(self) -> list[BrokerageAccount]:
        latest_holdings = _latest_holdings_subquery()
        rows = self._session.scalars(
            select(AccountModel)
            .join(latest_holdings, latest_holdings.c.account_id == AccountModel.id)
            .distinct()
            .order_by(AccountModel.name)
        ).all()
        return [self._account_from_model(row) for row in rows]

    @staticmethod
    def _account_from_model(row: AccountModel) -> BrokerageAccount:
        return BrokerageAccount(
            id=row.id,
            name=row.name,
            account_type=row.account_type,
            institution_name=row.institution_name,
            currency=row.currency,
            provider=row.provider,
            provider_account_id=row.provider_account_id,
            mask=row.mask,
            updated_at=row.updated_at,
            balance_current=Decimal(str(row.balance_current or 0)),
            credit_limit=(Decimal(str(row.credit_limit)) if row.credit_limit is not None else None),
            liability_details=row.liability_details,
        )


class SQLAlchemyPortfolioReadRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def resolve_overview_account_id(self, account_id: UUID | None) -> UUID | None:
        """Resolve an account-level view to its Plaid-first overview record."""
        if account_id is None:
            return None
        selected = self._session.get(AccountModel, account_id)
        if selected is None or _is_plaid_provider(selected.provider):
            return account_id
        key = _account_number_key(selected)
        if key is None:
            return account_id
        overview_ids = _overview_account_ids(self._session)
        overview_rows = self._session.scalars(
            select(AccountModel).where(AccountModel.id.in_(overview_ids))
        ).all()
        for row in overview_rows:
            if _is_plaid_provider(row.provider) and _account_number_key(row) == key:
                return row.id
        return account_id

    def _investment_account_ids(self) -> list[UUID]:
        overview_ids = _overview_account_ids(self._session)
        rows = self._session.scalars(
            select(AccountModel.id).where(
                AccountModel.id.in_(overview_ids),
                AccountModel.account_type.notin_(CASH_ACCOUNT_TYPES),
            )
        ).all()
        return list(rows)

    def _portfolio_value_account_ids(self) -> list[UUID]:
        rows = self._session.scalars(
            select(AccountModel.id).where(
                AccountModel.id.in_(_overview_account_ids(self._session)),
                or_(
                    AccountModel.account_type.in_(_HISTORY_CASH_TYPES),
                    AccountModel.account_type.notin_(CASH_ACCOUNT_TYPES),
                ),
            )
        ).all()
        return list(rows)

    def get_snapshot(self, account_id: UUID | None = None) -> PortfolioSnapshot:
        selected_account = self._session.get(AccountModel, account_id) if account_id else None
        holdings = self.list_holdings(account_id=account_id)
        if selected_account and selected_account.account_type in {
            "checking",
            "savings",
            "money_market",
        }:
            balance = Decimal(str(selected_account.balance_current or 0))
            return PortfolioSnapshot(
                total_market_value=Money(balance, selected_account.currency).rounded(),
                total_cost_basis=Money(balance, selected_account.currency).rounded(),
                total_unrealized_gain_loss=Money(Decimal("0"), selected_account.currency),
                total_unrealized_gain_loss_percent=Decimal("0"),
                cash_value=Money(balance, selected_account.currency).rounded(),
                holdings=[],
                allocation=[],
                performance=self._performance_points(account_id=account_id),
                last_updated_at=selected_account.updated_at,
            )
        total_market_value = sum(
            (holding.market_value.amount for holding in holdings),
            Decimal("0"),
        )
        total_cost_basis = sum((holding.cost_basis.amount for holding in holdings), Decimal("0"))
        invested_holdings = [
            holding for holding in holdings if not is_cash_equivalent(holding.security)
        ]
        invested_cost_basis = sum(
            (holding.cost_basis.amount for holding in invested_holdings),
            Decimal("0"),
        )
        gain_loss = sum(
            (
                holding.market_value.amount - holding.cost_basis.amount
                for holding in invested_holdings
            ),
            Decimal("0"),
        )
        gain_loss_percent = Decimal("0")
        if invested_cost_basis:
            gain_loss_percent = gain_loss / invested_cost_basis * Decimal("100")

        allocation = _build_allocation(holdings, total_market_value)

        latest_as_of = max((holding.as_of for holding in holdings), default=None)
        return PortfolioSnapshot(
            total_market_value=Money(total_market_value).rounded(),
            total_cost_basis=Money(total_cost_basis).rounded(),
            total_unrealized_gain_loss=Money(gain_loss).rounded(),
            total_unrealized_gain_loss_percent=gain_loss_percent,
            cash_value=self._cash_value(holdings),
            holdings=holdings,
            allocation=allocation,
            performance=self._performance_points(account_id=account_id),
            last_updated_at=latest_as_of,
            monthly_income=self._monthly_income(account_id=account_id),
        )

    def _monthly_income(self, account_id: UUID | None = None, months: int = 12) -> tuple[MonthlyIncome, ...]:
        """Dividend, interest and distribution income per calendar month.

        Covers the trailing ``months`` months including the current one, with
        zero-filled months so the series is always complete. Only investment
        accounts count: checking-account interest is not portfolio income.
        """
        if account_id is not None:
            account_ids = [account_id]
        else:
            account_ids = self._portfolio_value_account_ids()
        account_types = dict(
            self._session.execute(
                select(AccountModel.id, AccountModel.account_type).where(AccountModel.id.in_(account_ids))
            ).all()
        ) if account_ids else {}
        investment_ids = [key for key, kind in account_types.items() if is_investment_account(kind)]

        today = eastern_date()
        month_starts = []
        year, month = today.year, today.month
        for _ in range(months):
            month_starts.append(date(year, month, 1))
            year, month = (year - 1, 12) if month == 1 else (year, month - 1)
        month_starts.reverse()
        totals = {start: Decimal("0") for start in month_starts}

        if investment_ids:
            rows = self._session.execute(
                select(
                    InvestmentTransactionModel.provider,
                    InvestmentTransactionModel.transaction_type,
                    InvestmentTransactionModel.description,
                    InvestmentTransactionModel.trade_date,
                    InvestmentTransactionModel.amount,
                ).where(
                    InvestmentTransactionModel.account_id.in_(investment_ids),
                    InvestmentTransactionModel.trade_date >= month_starts[0],
                    InvestmentTransactionModel.trade_date <= today,
                )
            ).all()
            for provider, kind, description, trade_date, amount in rows:
                if not is_investment_income(kind, description or ""):
                    continue
                key = date(trade_date.year, trade_date.month, 1)
                totals[key] += income_amount(provider, Decimal(str(amount)))
        return tuple(MonthlyIncome(month=start, amount=Money(totals[start]).rounded()) for start in month_starts)

    def list_holdings(self, account_id: UUID | None = None) -> list[Holding]:
        if account_id is not None:
            latest_as_of = self._session.scalar(
                select(func.max(HoldingModel.as_of)).where(HoldingModel.account_id == account_id)
            )
            if latest_as_of is None:
                return []

            query: Select[tuple[HoldingModel]] = (
                select(HoldingModel)
                .where(
                    HoldingModel.account_id == account_id,
                    HoldingModel.as_of == latest_as_of,
                )
                .options(joinedload(HoldingModel.account), joinedload(HoldingModel.security))
                .order_by(desc(HoldingModel.market_value))
            )
            return [self._holding_from_model(row) for row in self._session.scalars(query).all()]

        latest_holdings = _latest_holdings_subquery()
        query = (
            select(HoldingModel)
            .join(
                latest_holdings,
                (HoldingModel.account_id == latest_holdings.c.account_id)
                & (HoldingModel.as_of == latest_holdings.c.latest_as_of),
            )
            .join(AccountModel, AccountModel.id == HoldingModel.account_id)
            # Include money-market account holdings (for example SPAXX), but
            # keep synthetic cash rows attached to checking/credit accounts
            # out of the investment holdings view.
            .where(
                AccountModel.id.in_(_overview_account_ids(self._session)),
                AccountModel.account_type.notin_(CASH_ACCOUNT_TYPES - {"money_market"}),
            )
            .options(joinedload(HoldingModel.account), joinedload(HoldingModel.security))
            .order_by(desc(HoldingModel.market_value))
        )
        return [self._holding_from_model(row) for row in self._session.scalars(query).all()]

    def previous_holding_values(
        self,
        holdings: list[Holding],
        *,
        exclude_same_day: bool = False,
    ) -> dict[tuple[UUID, UUID], Decimal]:
        """Return the most recent stored value before each current holding snapshot.

        Plaid holdings do not include a daily gain field. Comparing against the
        prior stored snapshot gives the dashboard a deterministic fallback that
        does not depend on a third-party quote service.
        """
        if not holdings:
            return {}

        account_ids = {holding.account_id for holding in holdings}
        security_ids = {holding.security.id for holding in holdings}
        rows = self._session.execute(
            select(
                HoldingModel.account_id,
                HoldingModel.security_id,
                HoldingModel.as_of,
                HoldingModel.market_value,
            )
            .where(
                HoldingModel.account_id.in_(account_ids),
                HoldingModel.security_id.in_(security_ids),
            )
            .order_by(desc(HoldingModel.as_of))
        ).all()

        current_dates = {
            (holding.account_id, holding.security.id): holding.as_of for holding in holdings
        }
        previous: dict[tuple[UUID, UUID], Decimal] = {}
        for account_id, security_id, as_of, market_value in rows:
            key = (account_id, security_id)
            current_as_of = current_dates.get(key)
            if current_as_of is None or as_of >= current_as_of or key in previous:
                continue
            # A Plaid sync can create multiple snapshots on the same day:
            # before and after a mutual-fund NAV is published. Same-day rows
            # are not a prior close and would incorrectly turn that NAV move
            # into zero.
            if exclude_same_day and eastern_date(as_of) == eastern_date(current_as_of):
                continue
            previous[key] = Decimal(str(market_value))
        return previous

    def previous_holding_prices(
        self,
        holdings: list[Holding],
        *,
        exclude_same_day: bool = False,
    ) -> dict[tuple[UUID, UUID], Decimal]:
        """Return the prior stored NAV/price for each current holding."""
        if not holdings:
            return {}
        account_ids = {holding.account_id for holding in holdings}
        security_ids = {holding.security.id for holding in holdings}
        rows = self._session.execute(
            select(
                HoldingModel.account_id,
                HoldingModel.security_id,
                HoldingModel.as_of,
                HoldingModel.price,
            )
            .where(
                HoldingModel.account_id.in_(account_ids),
                HoldingModel.security_id.in_(security_ids),
            )
            .order_by(desc(HoldingModel.as_of))
        ).all()
        current_dates = {
            (holding.account_id, holding.security.id): holding.as_of for holding in holdings
        }
        previous: dict[tuple[UUID, UUID], Decimal] = {}
        for account_id, security_id, as_of, price in rows:
            key = (account_id, security_id)
            current_as_of = current_dates.get(key)
            if current_as_of is None or as_of >= current_as_of or key in previous:
                continue
            if exclude_same_day and eastern_date(as_of) == eastern_date(current_as_of):
                continue
            previous[key] = Decimal(str(price))
        return previous

    def list_transactions(
        self,
        account_id: UUID | None = None,
        start_date: date | None = None,
        end_date: date | None = None,
        limit: int = 5000,
    ) -> list[InvestmentTransaction]:
        query = (
            select(InvestmentTransactionModel)
            .options(
                joinedload(InvestmentTransactionModel.account),
                joinedload(InvestmentTransactionModel.security),
            )
            .order_by(
                desc(InvestmentTransactionModel.trade_date),
                desc(InvestmentTransactionModel.settle_date).nullslast(),
                desc(InvestmentTransactionModel.amount),
                desc(InvestmentTransactionModel.id),
            )
            .limit(limit)
        )
        if account_id is not None:
            query = query.where(InvestmentTransactionModel.account_id == account_id)
        else:
            query = query.where(
                InvestmentTransactionModel.account_id.in_(_overview_account_ids(self._session))
            )
        if start_date is not None:
            query = query.where(InvestmentTransactionModel.trade_date >= start_date)
        if end_date is not None:
            query = query.where(InvestmentTransactionModel.trade_date <= end_date)
        return [self._transaction_from_model(row) for row in self._session.scalars(query).all()]

    def list_activity_months(self, account_id: UUID | None = None) -> list[ActivityMonth]:
        # Distinct dates, grouped into months in Python: to_char() is Postgres-only
        # and broke this on SQLite (local and desktop builds).
        query = select(InvestmentTransactionModel.trade_date).distinct()
        if account_id is not None:
            query = query.where(InvestmentTransactionModel.account_id == account_id)
        month_keys = sorted(
            {trade_date.strftime("%Y-%m") for trade_date in self._session.scalars(query).all() if trade_date},
            reverse=True,
        )

        months: list[ActivityMonth] = []
        for key in month_keys:
            year, month = map(int, key.split("-"))
            last_day = calendar.monthrange(year, month)[1]
            start = date(year, month, 1)
            end = date(year, month, last_day)
            months.append(
                ActivityMonth(
                    id=key,
                    label=start.strftime("%B %Y"),
                    start_date=start,
                    end_date=end,
                )
            )
        return months

    def list_checking_statements(self, account_id: UUID | None = None) -> list[CheckingStatement]:
        query = select(CheckingStatementModel).order_by(
            desc(CheckingStatementModel.period_end),
            desc(CheckingStatementModel.period_start),
        )
        if account_id is not None:
            query = query.where(CheckingStatementModel.account_id == account_id)
        return [
            self._checking_statement_from_model(row) for row in self._session.scalars(query).all()
        ]

    def _performance_points(self, account_id: UUID | None = None) -> list[PerformancePoint]:
        if account_id is not None:
            return self._performance_points_for_accounts([account_id])
        portfolio_value_ids = self._portfolio_value_account_ids()
        if not portfolio_value_ids:
            return []
        return self._performance_points_for_accounts(portfolio_value_ids)

    def _performance_points_for_accounts(self, account_ids: list[UUID]) -> list[PerformancePoint]:
        rows = self._session.execute(
            select(
                HoldingModel.account_id,
                HoldingModel.as_of,
                func.sum(HoldingModel.market_value),
            )
            .where(HoldingModel.account_id.in_(account_ids))
            .group_by(HoldingModel.account_id, HoldingModel.as_of)
            .order_by(HoldingModel.as_of)
        ).all()

        by_account: dict[UUID, list[tuple[date, Decimal]]] = {}
        for account_key, as_of, total_value in rows:
            by_account.setdefault(account_key, []).append((eastern_date(as_of), Decimal(str(total_value))))

        checking_accounts = self._session.scalars(
            select(AccountModel).where(
                AccountModel.id.in_(account_ids),
                AccountModel.account_type.in_(_HISTORY_CASH_TYPES),
            )
        ).all()
        for account in checking_accounts:
            if Decimal(str(account.balance_current or 0)) <= 0:
                continue
            timeline = self._checking_performance_timeline(account)
            if timeline:
                by_account[account.id] = timeline

        brokerage_accounts = self._session.scalars(
            select(AccountModel)
            .where(
                AccountModel.id.in_(account_ids),
                AccountModel.account_type.notin_(CASH_ACCOUNT_TYPES),
            )
        ).all()
        reconstructor = BrokerageHistoryReconstructor()
        for account in brokerage_accounts:
            latest_as_of = self._session.scalar(
                select(func.max(HoldingModel.as_of)).where(HoldingModel.account_id == account.id)
            )
            if latest_as_of is None:
                continue
            holding_rows = self._session.scalars(
                select(HoldingModel)
                .where(
                    HoldingModel.account_id == account.id,
                    HoldingModel.as_of == latest_as_of,
                )
                .options(joinedload(HoldingModel.security))
            ).all()
            transaction_rows = self._session.scalars(
                select(InvestmentTransactionModel)
                .where(InvestmentTransactionModel.account_id == account.id)
                .options(joinedload(InvestmentTransactionModel.security))
                .order_by(InvestmentTransactionModel.trade_date)
            ).all()
            try:
                reconstructed = reconstructor.reconstruct(
                    [
                        _HistoricalHolding(
                            symbol=row.security.symbol,
                            security_type=row.security.security_type,
                            quantity=Decimal(str(row.quantity)),
                            market_value=Decimal(str(row.market_value)),
                        )
                        for row in holding_rows
                    ],
                    [
                        _HistoricalTransaction(
                            security=(
                                _HistoricalHolding(
                                    symbol=row.security.symbol,
                                    security_type=row.security.security_type,
                                    quantity=Decimal("0"),
                                    market_value=Decimal("0"),
                                )
                                if row.security is not None
                                else None
                            ),
                            trade_date=row.trade_date,
                            quantity=(Decimal(str(row.quantity)) if row.quantity is not None else None),
                            amount=Decimal(str(row.amount)),
                        )
                        for row in transaction_rows
                    ],
                    eastern_date(latest_as_of),
                )
            except (AttributeError, TypeError, ValueError, OverflowError):
                # Historical reconstruction is an enhancement over the
                # institution snapshot. Never make the dashboard unavailable
                # because one malformed or unsupported security cannot be
                # valued.
                reconstructed = []
            if reconstructed:
                by_account[account.id] = reconstructed

        if not by_account:
            return []

        account_types = dict(
            self._session.execute(
                select(AccountModel.id, AccountModel.account_type).where(AccountModel.id.in_(account_ids))
            ).all()
        )

        all_dates = sorted({day for timeline in by_account.values() for day, _ in timeline})
        # Walk each account's (date-ordered) timeline once alongside the chart
        # dates, carrying the latest value forward. Re-scanning every timeline
        # for every date was quadratic and made each dashboard load take seconds.
        ordered = {
            account_id: sorted(timeline, key=lambda point: point[0])
            for account_id, timeline in by_account.items()
        }
        positions = dict.fromkeys(ordered, 0)
        carried: dict[UUID, Decimal | None] = dict.fromkeys(ordered)
        points: list[PerformancePoint] = []
        for day in all_dates:
            total = Decimal("0")
            investments = Decimal("0")
            checking = Decimal("0")
            savings = Decimal("0")
            included_accounts = 0
            included_investments = 0
            included_checking = 0
            included_savings = 0
            for account_id, timeline in ordered.items():
                index = positions[account_id]
                while index < len(timeline) and timeline[index][0] <= day:
                    carried[account_id] = timeline[index][1]
                    index += 1
                positions[account_id] = index
                latest_value = carried[account_id]
                if latest_value is not None:
                    total += latest_value
                    if account_types.get(account_id) == "checking":
                        checking += latest_value
                        included_checking += 1
                    elif account_types.get(account_id) in _SAVINGS_TYPES:
                        savings += latest_value
                        included_savings += 1
                    else:
                        investments += latest_value
                        included_investments += 1
                    included_accounts += 1
            if included_accounts:
                points.append(
                    PerformancePoint(
                        date=day,
                        value=Money(total).rounded(),
                        investments=(Money(investments).rounded() if included_investments else None),
                        checking=(Money(checking).rounded() if included_checking else None),
                        savings=(Money(savings).rounded() if included_savings else None),
                    )
                )
        if points:
            # The final chart point must agree with the current dashboard
            # snapshot. Historical brokerage reconstruction is intentionally
            # approximate, while the summary cards use the institution's
            # latest holdings/balances. Reconcile only today's/latest point
            # so the chart does not contradict the authoritative snapshot.
            current_investments = Decimal("0")
            current_checking = Decimal("0")
            current_savings = Decimal("0")
            latest_holdings = self.list_holdings(
                account_id=account_ids[0] if len(account_ids) == 1 else None
            )
            scoped_account_ids = set(account_ids)
            for holding in latest_holdings:
                if holding.account_id not in scoped_account_ids:
                    continue
                if account_types.get(holding.account_id) in _HISTORY_CASH_TYPES:
                    continue
                current_investments += holding.market_value.amount
            for account in self._session.scalars(
                select(AccountModel).where(AccountModel.id.in_(account_ids))
            ).all():
                if account.account_type == "checking":
                    current_checking += Decimal(str(account.balance_current or 0))
                elif account.account_type in _SAVINGS_TYPES:
                    current_savings += Decimal(str(account.balance_current or 0))
            current_total = current_investments + current_checking + current_savings
            # The chart plots trading days only. A snapshot taken on a weekend
            # or market holiday represents the preceding session's close, so
            # date the reconciled point to that session; otherwise the chart
            # drops it and shows the unreconciled estimate instead.
            reconciled_date = points[-1].date
            if not is_trading_day(reconciled_date):
                reconciled_date = previous_trading_day(reconciled_date)
            points = [point for point in points if point.date < reconciled_date]
            points.append(
                PerformancePoint(
                    date=reconciled_date,
                    value=Money(current_total).rounded(),
                    investments=Money(current_investments).rounded() if current_investments else None,
                    checking=Money(current_checking).rounded() if current_checking else None,
                    savings=Money(current_savings).rounded() if current_savings else None,
                )
            )
        return points


    def _checking_performance_timeline(
        self, account: AccountModel
    ) -> list[tuple[date, Decimal]]:
        transactions = self._session.scalars(
            select(InvestmentTransactionModel)
            .where(InvestmentTransactionModel.account_id == account.id)
            .order_by(InvestmentTransactionModel.trade_date)
        ).all()
        current = Decimal(str(account.balance_current or 0))
        if not transactions:
            if current == 0:
                return []
            return [(eastern_date(account.updated_at), current)]

        by_day: dict[date, Decimal] = {}
        for transaction in transactions:
            by_day[transaction.trade_date] = by_day.get(transaction.trade_date, Decimal("0")) + Decimal(
                str(transaction.amount)
            )
        first_day = min(by_day)
        last_day = max(eastern_date(), eastern_date(account.updated_at))
        after_day = sum(by_day.values(), Decimal("0"))
        points: list[tuple[date, Decimal]] = []
        day = first_day
        while day <= last_day:
            after_day -= by_day.get(day, Decimal("0"))
            points.append((day, current - after_day))
            day += timedelta(days=1)
        return points

    @staticmethod
    def _cash_value(holdings: list[Holding]) -> Money:
        amount = sum(
            (
                holding.market_value.amount
                for holding in holdings
                if is_cash_equivalent(holding.security)
            ),
            Decimal("0"),
        )
        return Money(amount).rounded()

    @staticmethod
    def _security_from_model(row: SecurityModel) -> Security:
        return Security(
            id=row.id,
            symbol=row.symbol,
            name=row.name,
            security_type=row.security_type,
            currency=row.currency,
            cusip=row.cusip,
            isin=row.isin,
        )

    def _holding_from_model(self, row: HoldingModel) -> Holding:
        imported_daily_gain = (
            Money(Decimal(row.daily_gain_loss), row.security.currency).rounded()
            if row.daily_gain_loss is not None
            else None
        )
        imported_daily_gain_percent = (
            Decimal(row.daily_gain_loss_percent)
            if row.daily_gain_loss_percent is not None
            else None
        )
        return Holding(
            id=row.id,
            account_id=row.account_id,
            account_name=row.account.name,
            security=self._security_from_model(row.security),
            quantity=Decimal(row.quantity),
            cost_basis=Money(Decimal(row.cost_basis), row.security.currency).rounded(),
            market_value=Money(Decimal(row.market_value), row.security.currency).rounded(),
            price=Money(Decimal(row.price), row.security.currency),
            as_of=row.as_of,
            imported_daily_gain_loss=imported_daily_gain,
            imported_daily_gain_loss_percent=imported_daily_gain_percent,
            provider=row.account.provider,
        )

    def _transaction_from_model(self, row: InvestmentTransactionModel) -> InvestmentTransaction:
        return InvestmentTransaction(
            id=row.id,
            account_id=row.account_id,
            account_name=row.account.name,
            security=self._security_from_model(row.security) if row.security else None,
            transaction_type=row.transaction_type,
            category=resolve_checking_category(
                row.description,
                row.transaction_type,
                Decimal(row.amount),
                row.category,
            ),
            trade_date=row.trade_date,
            settle_date=row.settle_date,
            quantity=Decimal(row.quantity) if row.quantity is not None else None,
            price=Money(Decimal(row.price)) if row.price is not None else None,
            amount=Money(Decimal(row.amount)).rounded(),
            fees=Money(Decimal(row.fees)).rounded(),
            description=row.description,
        )

    def _checking_statement_from_model(self, row: CheckingStatementModel) -> CheckingStatement:
        return CheckingStatement(
            id=row.id,
            account_id=row.account_id,
            source_file_name=row.source_file_name,
            period_start=row.period_start,
            period_end=row.period_end,
            beginning_balance=Money(Decimal(row.beginning_balance)).rounded(),
            ending_balance=Money(Decimal(row.ending_balance)).rounded(),
            transaction_count=row.transaction_count,
            transaction_net=Money(Decimal(row.transaction_net)).rounded(),
            minimum_payment=(Money(Decimal(row.minimum_payment)).rounded() if row.minimum_payment is not None else None),
        )


@dataclass(frozen=True)
class _HistoricalHolding:
    symbol: str
    security_type: str
    quantity: Decimal
    market_value: Decimal


@dataclass(frozen=True)
class _HistoricalTransaction:
    security: _HistoricalHolding | None
    trade_date: date
    quantity: Decimal | None
    amount: Decimal


class SQLAlchemyIntegrationRepository(IntegrationRepository):
    def __init__(self, session: Session) -> None:
        self._session = session

    def save_connection(
        self,
        provider: str,
        institution_name: str,
        encrypted_access_token: str,
        external_item_id: str | None,
    ) -> StoredConnection:
        row = IntegrationConnectionModel(
            provider=provider,
            institution_name=institution_name,
            encrypted_access_token=encrypted_access_token,
            external_item_id=external_item_id,
            status="active",
        )
        self._session.add(row)
        self._session.commit()
        self._session.refresh(row)
        return self._stored_connection(row)

    def get_latest_active_connection(self, provider: str) -> StoredConnection | None:
        row = self._session.scalars(
            select(IntegrationConnectionModel)
            .where(
                IntegrationConnectionModel.provider == provider,
                IntegrationConnectionModel.status == "active",
            )
            .order_by(desc(IntegrationConnectionModel.created_at))
            .limit(1)
        ).first()
        return self._stored_connection(row) if row else None

    def list_active_connections(self, provider: str) -> list[StoredConnection]:
        rows = self._session.scalars(
            select(IntegrationConnectionModel)
            .where(
                IntegrationConnectionModel.provider == provider,
                IntegrationConnectionModel.status == "active",
            )
            .order_by(desc(IntegrationConnectionModel.created_at))
        ).all()
        return [self._stored_connection(row) for row in rows]

    def get_active_connection_by_item_id(
        self, provider: str, external_item_id: str
    ) -> StoredConnection | None:
        row = self._session.scalars(
            select(IntegrationConnectionModel)
            .where(
                IntegrationConnectionModel.provider == provider,
                IntegrationConnectionModel.external_item_id == external_item_id,
                IntegrationConnectionModel.status == "active",
            )
            .limit(1)
        ).first()
        return self._stored_connection(row) if row else None

    def get_active_connection_by_id(
        self, provider: str, connection_id: str
    ) -> StoredConnection | None:
        row = self._session.scalar(
            select(IntegrationConnectionModel).where(
                IntegrationConnectionModel.id == UUID(connection_id),
                IntegrationConnectionModel.provider == provider,
                IntegrationConnectionModel.status == "active",
            )
        )
        return self._stored_connection(row) if row else None

    def get_provider_account_ids(self, provider: str) -> set[str]:
        rows = self._session.scalars(
            select(AccountModel.provider_account_id).where(
                AccountModel.provider == provider,
                AccountModel.provider_account_id.is_not(None),
            )
        )
        return {account_id for account_id in rows if account_id}

    def get_connection_account_masks(self, connection_id: str) -> tuple[str, ...]:
        rows = self._session.scalars(
            select(AccountModel.mask)
            .where(
                AccountModel.connection_id == UUID(connection_id),
                AccountModel.mask.is_not(None),
            )
            .order_by(AccountModel.mask)
        ).all()
        return tuple(dict.fromkeys(str(mask) for mask in rows if mask))

    def deactivate_connection(self, connection_id: str) -> None:
        self._session.query(IntegrationConnectionModel).filter(
            IntegrationConnectionModel.id == UUID(connection_id)
        ).update({"status": "inactive", "updated_at": datetime.now(UTC)})
        self._session.commit()

    def delete_connection(self, connection_id: str) -> None:
        row = self._session.get(IntegrationConnectionModel, UUID(connection_id))
        if row is not None:
            self._session.delete(row)
            self._session.commit()

    def replace_investment_data(
        self,
        connection_id: str,
        provider: str,
        result: InvestmentSyncResult,
        transactions_cursor: str | None = None,
    ) -> None:
        writer = SQLAlchemyInvestmentDataWriter(self._session)
        account_ids = writer.upsert_accounts(
            provider,
            result,
            connection_id=UUID(connection_id),
        )
        security_ids = writer.upsert_securities(provider, result)
        writer.insert_holdings(provider, account_ids, security_ids, result)
        writer.remove_transactions(provider, result.removed_transaction_ids)
        writer.upsert_transactions(provider, account_ids, security_ids, result)
        self._session.query(IntegrationConnectionModel).filter(
            IntegrationConnectionModel.id == UUID(connection_id)
        ).update({
            "last_synced_at": datetime.now(UTC),
            "updated_at": datetime.now(UTC),
            "transactions_cursor": transactions_cursor,
        })
        self._session.commit()

    def _upsert_accounts(
        self,
        connection_id: str,
        provider: str,
        result: InvestmentSyncResult,
    ) -> dict[str, UUID]:
        return SQLAlchemyInvestmentDataWriter(self._session).upsert_accounts(
            provider,
            result,
            connection_id=UUID(connection_id),
        )

    def _upsert_securities(
        self,
        provider: str,
        result: InvestmentSyncResult,
    ) -> dict[str, UUID]:
        return SQLAlchemyInvestmentDataWriter(self._session).upsert_securities(provider, result)

    def _insert_holdings(
        self,
        account_ids: dict[str, UUID],
        security_ids: dict[str, UUID],
        result: InvestmentSyncResult,
    ) -> None:
        SQLAlchemyInvestmentDataWriter(self._session).insert_holdings(
            "institution_csv",
            account_ids,
            security_ids,
            result,
        )

    def _upsert_transactions(
        self,
        provider: str,
        account_ids: dict[str, UUID],
        security_ids: dict[str, UUID],
        result: InvestmentSyncResult,
    ) -> None:
        SQLAlchemyInvestmentDataWriter(self._session).upsert_transactions(
            provider,
            account_ids,
            security_ids,
            result,
        )

    @staticmethod
    def _stored_connection(row: IntegrationConnectionModel) -> StoredConnection:
        return StoredConnection(
            id=str(row.id),
            provider=row.provider,
            encrypted_access_token=row.encrypted_access_token,
            institution_name=row.institution_name,
            status=row.status,
            transactions_cursor=row.transactions_cursor,
        )


class SQLAlchemyCsvImportRepository:
    IMPORT_PROVIDERS = {
        "fidelity_csv",
        "chase_csv",
        "chase_pdf",
        "chase_import",
        "ofx_import",
    }

    def __init__(self, session: Session) -> None:
        self._session = session
        self._writer = SQLAlchemyInvestmentDataWriter(session)

    def remove_stale_transactions(
        self,
        provider: str,
        provider_account_id: str,
        keep_provider_transaction_ids: set[str],
        trade_date_start: date | None = None,
        trade_date_end: date | None = None,
    ) -> int:
        if not keep_provider_transaction_ids:
            return 0

        account_id = self._session.scalar(
            select(AccountModel.id).where(
                AccountModel.provider == provider,
                AccountModel.provider_account_id == provider_account_id,
            )
        )
        if account_id is None:
            return 0

        query = self._session.query(InvestmentTransactionModel).filter(
            InvestmentTransactionModel.provider == provider,
            InvestmentTransactionModel.account_id == account_id,
            InvestmentTransactionModel.provider_transaction_id.notin_(
                keep_provider_transaction_ids
            ),
        )
        if trade_date_start is not None:
            query = query.filter(InvestmentTransactionModel.trade_date >= trade_date_start)
        if trade_date_end is not None:
            query = query.filter(InvestmentTransactionModel.trade_date <= trade_date_end)

        return query.delete(synchronize_session=False)

    def remove_stale_accounts(self, provider: str, keep_provider_account_ids: set[str]) -> int:
        if not keep_provider_account_ids:
            return 0

        stale_ids = list(
            self._session.scalars(
                select(AccountModel.id).where(
                    AccountModel.provider == provider,
                    AccountModel.provider_account_id.notin_(keep_provider_account_ids),
                )
            ).all()
        )
        if not stale_ids:
            return 0

        self._session.query(HoldingModel).filter(HoldingModel.account_id.in_(stale_ids)).delete(
            synchronize_session=False
        )
        self._session.query(InvestmentTransactionModel).filter(
            InvestmentTransactionModel.account_id.in_(stale_ids)
        ).delete(synchronize_session=False)
        self._session.query(AccountModel).filter(AccountModel.id.in_(stale_ids)).delete(
            synchronize_session=False
        )
        return len(stale_ids)

    def clear_imported_data(self) -> dict[str, int]:
        account_ids = list(
            self._session.scalars(
                select(AccountModel.id).where(AccountModel.provider.in_(self.IMPORT_PROVIDERS))
            ).all()
        )
        security_ids = list(
            self._session.scalars(
                select(SecurityModel.id).where(SecurityModel.provider.in_(self.IMPORT_PROVIDERS))
            ).all()
        )

        transaction_count = (
            self._session.query(InvestmentTransactionModel)
            .filter(InvestmentTransactionModel.provider.in_(self.IMPORT_PROVIDERS))
            .delete(synchronize_session=False)
        )
        holding_count = 0
        if account_ids:
            self._session.query(CheckingStatementModel).filter(
                CheckingStatementModel.account_id.in_(account_ids)
            ).delete(synchronize_session=False)
            holding_count = (
                self._session.query(HoldingModel)
                .filter(HoldingModel.account_id.in_(account_ids))
                .delete(synchronize_session=False)
            )
            self._session.query(AccountModel).filter(AccountModel.id.in_(account_ids)).delete(
                synchronize_session=False
            )
        if security_ids:
            self._session.query(SecurityModel).filter(SecurityModel.id.in_(security_ids)).delete(
                synchronize_session=False
            )

        # Keep the ledger so the watcher does not immediately reimport cleared files.
        self._session.query(ImportFileModel).filter(
            ImportFileModel.status.in_(["imported", "duplicate", "detected"])
        ).update({"status": "cleared", "message": "Local imported data was cleared."})

        self._session.commit()
        return {
            "accounts": len(account_ids),
            "securities": len(security_ids),
            "holdings": holding_count,
            "transactions": transaction_count,
        }

    def commit(self) -> None:
        self._session.commit()

    def import_investment_data(
        self,
        provider: str,
        result: InvestmentSyncResult,
    ) -> dict[str, int]:
        account_ids = self._writer.upsert_accounts(provider, result, connection_id=None)
        security_ids = self._writer.upsert_securities(provider, result)
        self._writer.insert_holdings(provider, account_ids, security_ids, result)
        self._writer.upsert_transactions(provider, account_ids, security_ids, result)
        self._writer.upsert_checking_statements(provider, account_ids, result)
        self._session.flush()
        return {
            "accounts": len(result.accounts),
            "securities": len(result.securities),
            "holdings": len(result.holdings),
            "transactions": len(result.transactions),
        }


def _is_cash_security(security: SecurityModel | None) -> bool:
    if security is None:
        return False
    symbol = (security.symbol or "").rstrip("*").strip().upper()
    security_type = (security.security_type or "").strip().lower().replace("-", "_")
    return symbol in {"SPAXX", "FDRXX", "FCASH", "CORE", "CASH", "VMFXX", "SPRXX", "VMMXX", "FZDXX"} or security_type in {"cash", "money_market"}


class SQLAlchemyInvestmentDataWriter:
    def __init__(self, session: Session) -> None:
        self._session = session

    def _find_account(self, provider: str, account) -> AccountModel | None:
        row = self._session.scalar(
            select(AccountModel).where(
                AccountModel.provider == provider,
                AccountModel.provider_account_id == account.provider_account_id,
            )
        )
        if row is None and account.mask:
            # Provider account ids are not immutable across relinks. Reuse
            # an existing masked account when Plaid presents a new id so
            # refreshes cannot create a second visible account.
            owner_id = self._session.info.get("owner_id")
            query = select(AccountModel).where(
                AccountModel.provider == provider,
                AccountModel.account_type == account.account_type,
                AccountModel.mask == account.mask,
            )
            if owner_id is not None:
                query = query.where(AccountModel.owner_id == owner_id)
            row = self._session.scalar(query.order_by(AccountModel.updated_at.desc()))
        return row

    def upsert_accounts(
        self,
        provider: str,
        result: InvestmentSyncResult,
        connection_id: UUID | None,
    ) -> dict[str, UUID]:
        # Check the plan's account limit before writing anything, so a file or
        # link that would go over it changes nothing.
        new_account_ids = {
            account.provider_account_id
            for account in result.accounts
            if self._find_account(provider, account) is None
        }
        check_new_accounts(self._session, len(new_account_ids))
        ids: dict[str, UUID] = {}
        for account in result.accounts:
            row = self._find_account(provider, account)
            if row is None:
                row = AccountModel(
                    connection_id=connection_id,
                    provider=provider,
                    provider_account_id=account.provider_account_id,
                    name=account.name,
                    mask=account.mask,
                    account_type=account.account_type,
                    institution_name=account.institution_name,
                    currency=account.currency,
                    credit_limit=account.credit_limit,
                    liability_details=account.liability_details,
                )
                self._session.add(row)
            else:
                row.connection_id = connection_id
                row.name = account.name
                row.mask = account.mask
                row.account_type = account.account_type
                incoming_institution = account.institution_name.strip()
                if incoming_institution.lower() != "linked institution" or not row.institution_name.strip():
                    row.institution_name = incoming_institution
                row.currency = account.currency
                row.credit_limit = account.credit_limit
                row.liability_details = account.liability_details
            row.balance_current = account.balance_current
            row.updated_at = datetime.now(UTC)
            self._session.flush()
            ids[account.provider_account_id] = row.id
        return ids

    def upsert_securities(
        self,
        provider: str,
        result: InvestmentSyncResult,
    ) -> dict[str, UUID]:
        ids: dict[str, UUID] = {}
        for security in result.securities:
            row = self._session.scalar(
                select(SecurityModel).where(
                    SecurityModel.provider == provider,
                    SecurityModel.provider_security_id == security.provider_security_id,
                )
            )
            if row is None:
                row = SecurityModel(
                    provider=provider,
                    provider_security_id=security.provider_security_id,
                    symbol=security.symbol,
                    name=security.name,
                    security_type=security.security_type,
                    cusip=security.cusip,
                    isin=security.isin,
                    currency=security.currency,
                )
                self._session.add(row)
            else:
                row.symbol = security.symbol
                row.name = security.name
                row.security_type = security.security_type
                row.cusip = security.cusip
                row.isin = security.isin
                row.currency = security.currency
                row.updated_at = datetime.now(UTC)
            self._session.flush()
            ids[security.provider_security_id] = row.id
        return ids

    def insert_holdings(
        self,
        provider: str,
        account_ids: dict[str, UUID],
        security_ids: dict[str, UUID],
        result: InvestmentSyncResult,
    ) -> None:
        holdings_to_insert = list(result.holdings)
        holdings_by_account: dict[str, list[SyncedHolding]] = {}
        for holding in holdings_to_insert:
            holdings_by_account.setdefault(holding.provider_account_id, []).append(holding)

        # Plaid/Fidelity can return a sweep cash balance while temporarily
        # omitting the account's securities. Do not let that partial response
        # hide previously imported positions in the new latest snapshot.
        for provider_account_id, account_holdings in holdings_by_account.items():
            if not _is_plaid_provider(provider):
                break
            if not account_holdings or any(
                not _is_cash_security(
                    self._session.get(SecurityModel, security_ids.get(holding.provider_security_id))
                )
                for holding in account_holdings
            ):
                continue
            account_id = account_ids.get(provider_account_id)
            snapshot_at = max(holding.as_of for holding in account_holdings)
            if account_id is None:
                continue
            previous_as_of = self._session.scalar(
                select(func.max(HoldingModel.as_of)).where(
                    HoldingModel.account_id == account_id,
                    HoldingModel.as_of < snapshot_at,
                )
            )
            if previous_as_of is None:
                continue
            previous_rows = self._session.scalars(
                select(HoldingModel)
                .where(
                    HoldingModel.account_id == account_id,
                    HoldingModel.as_of == previous_as_of,
                )
                .options(joinedload(HoldingModel.security))
            ).all()
            current_security_ids = {
                security_ids[holding.provider_security_id]
                for holding in account_holdings
                if holding.provider_security_id in security_ids
            }
            for previous in previous_rows:
                if _is_cash_security(previous.security) or previous.security_id in current_security_ids:
                    continue
                security_ids.setdefault(previous.security.provider_security_id, previous.security_id)
                holdings_to_insert.append(
                    SyncedHolding(
                        provider_account_id=provider_account_id,
                        provider_security_id=previous.security.provider_security_id,
                        quantity=Decimal(str(previous.quantity)),
                        cost_basis=Decimal(str(previous.cost_basis)),
                        market_value=Decimal(str(previous.market_value)),
                        price=Decimal(str(previous.price)),
                        as_of=snapshot_at,
                        # A carried-forward holding is not a fresh Plaid
                        # quote. Never carry yesterday's daily gain into the
                        # current snapshot.
                        daily_gain_loss=None,
                        daily_gain_loss_percent=None,
                    )
                )

        for holding in holdings_to_insert:
            account_id = account_ids.get(holding.provider_account_id)
            security_id = security_ids.get(holding.provider_security_id)
            if account_id is None or security_id is None:
                continue
            row = self._session.scalar(
                select(HoldingModel).where(
                    HoldingModel.account_id == account_id,
                    HoldingModel.security_id == security_id,
                    HoldingModel.as_of == holding.as_of,
                )
            )
            if row is None:
                row = HoldingModel(
                    account_id=account_id,
                    security_id=security_id,
                    as_of=holding.as_of,
                )
                self._session.add(row)
            row.quantity = holding.quantity
            row.cost_basis = holding.cost_basis
            row.market_value = holding.market_value
            row.price = holding.price
            row.daily_gain_loss = holding.daily_gain_loss
            row.daily_gain_loss_percent = holding.daily_gain_loss_percent


    def upsert_transactions(
        self,
        provider: str,
        account_ids: dict[str, UUID],
        security_ids: dict[str, UUID],
        result: InvestmentSyncResult,
    ) -> None:
        rule_categories = {
            (rule.account_id, rule.merchant_key): rule.category
            for rule in self._session.scalars(select(MerchantCategoryRuleModel)).all()
        }
        seen_fingerprints: set[tuple] = set()
        for transaction in result.transactions:
            if _is_plaid_provider(provider):
                fingerprint = (
                    transaction.provider_account_id,
                    transaction.trade_date,
                    transaction.settle_date,
                    transaction.transaction_type,
                    transaction.quantity,
                    transaction.price,
                    transaction.amount,
                    transaction.fees,
                    transaction.description.strip().casefold(),
                )
                if fingerprint in seen_fingerprints:
                    continue
                seen_fingerprints.add(fingerprint)
            account_id = account_ids.get(transaction.provider_account_id)
            if account_id is None:
                continue
            security_id = (
                security_ids.get(transaction.provider_security_id)
                if transaction.provider_security_id
                else None
            )
            row = self._session.scalar(
                select(InvestmentTransactionModel).where(
                    InvestmentTransactionModel.provider == provider,
                    InvestmentTransactionModel.provider_transaction_id
                    == transaction.provider_transaction_id,
                )
            )
            if row is None:
                row = InvestmentTransactionModel(
                    provider=provider,
                    provider_transaction_id=transaction.provider_transaction_id,
                )
                self._session.add(row)
            row.account_id = account_id
            row.security_id = security_id
            row.transaction_type = transaction.transaction_type
            merchant_key = merchant_fingerprint(transaction.description)
            row.category = rule_categories.get((account_id, merchant_key), transaction.category)
            row.trade_date = transaction.trade_date
            row.settle_date = transaction.settle_date
            row.quantity = transaction.quantity
            row.price = transaction.price
            row.amount = transaction.amount
            row.fees = transaction.fees
            row.description = transaction.description
            # SessionLocal disables autoflush. Flush before the next lookup so an
            # existing transaction in this batch is updated instead of inserted twice.
            self._session.flush()

        if _is_plaid_provider(provider):
            self._remove_exact_duplicate_transactions(provider, set(account_ids.values()))

    def _remove_exact_duplicate_transactions(self, provider: str, account_ids: set[UUID]) -> None:
        if not account_ids:
            return
        rows = self._session.scalars(
            select(InvestmentTransactionModel)
            .where(
                InvestmentTransactionModel.provider == provider,
                InvestmentTransactionModel.account_id.in_(account_ids),
            )
            .order_by(InvestmentTransactionModel.created_at, InvestmentTransactionModel.id)
        ).all()
        seen: set[tuple] = set()
        for row in rows:
            fingerprint = (
                row.account_id,
                row.trade_date,
                row.settle_date,
                row.transaction_type,
                row.quantity,
                row.price,
                row.amount,
                row.fees,
                row.description.strip().casefold(),
            )
            if fingerprint in seen:
                self._session.delete(row)
            else:
                seen.add(fingerprint)

    def remove_transactions(self, provider: str, transaction_ids: tuple[str, ...]) -> None:
        if not transaction_ids:
            return
        self._session.query(InvestmentTransactionModel).filter(
            InvestmentTransactionModel.provider == provider,
            InvestmentTransactionModel.provider_transaction_id.in_(transaction_ids),
        ).delete(synchronize_session=False)

    def upsert_checking_statements(
        self,
        provider: str,
        account_ids: dict[str, UUID],
        result: InvestmentSyncResult,
    ) -> None:
        for statement in result.statements:
            account_id = account_ids.get(statement.provider_account_id)
            if account_id is None:
                continue
            row = self._session.scalar(
                select(CheckingStatementModel).where(
                    CheckingStatementModel.account_id == account_id,
                    CheckingStatementModel.source_file_name == statement.source_file_name,
                )
            )
            if row is None:
                row = CheckingStatementModel(
                    account_id=account_id,
                    source_file_name=statement.source_file_name,
                )
                self._session.add(row)
            row.provider = provider
            row.period_start = statement.period_start
            row.period_end = statement.period_end
            row.beginning_balance = statement.beginning_balance
            row.ending_balance = statement.ending_balance
            row.transaction_count = statement.transaction_count
            row.transaction_net = statement.transaction_net
            row.minimum_payment = statement.minimum_payment
            row.updated_at = datetime.now(UTC)
