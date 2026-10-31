import calendar
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import Select, desc, func, select
from sqlalchemy.orm import Session, joinedload

from app.application.merchant_category_rules import merchant_fingerprint
from app.application.transaction_categories import resolve_checking_category
from app.application.ports import (
    IntegrationRepository,
    InvestmentSyncResult,
    StoredConnection,
)
from app.domain.accounts.entities import CASH_ACCOUNT_TYPES, BrokerageAccount
from app.domain.common import Money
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
from app.infrastructure.models import (
    AccountModel,
    CheckingStatementModel,
    HoldingModel,
    ImportFileModel,
    IntegrationConnectionModel,
    InvestmentTransactionModel,
    MerchantCategoryRuleModel,
    SecurityModel,
)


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
        )


class SQLAlchemyPortfolioReadRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def _investment_account_ids(self) -> list[UUID]:
        rows = self._session.scalars(
            select(AccountModel.id).where(AccountModel.account_type.notin_(CASH_ACCOUNT_TYPES))
        ).all()
        return list(rows)

    def _portfolio_value_account_ids(self) -> list[UUID]:
        cash_only_types = CASH_ACCOUNT_TYPES - {"checking"}
        rows = self._session.scalars(
            select(AccountModel.id).where(AccountModel.account_type.notin_(cash_only_types))
        ).all()
        return list(rows)

    def get_snapshot(self, account_id: UUID | None = None) -> PortfolioSnapshot:
        holdings = self.list_holdings(account_id=account_id)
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
        )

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
                .where(AccountModel.account_type.notin_(CASH_ACCOUNT_TYPES))
            .options(joinedload(HoldingModel.account), joinedload(HoldingModel.security))
            .order_by(desc(HoldingModel.market_value))
        )
        return [self._holding_from_model(row) for row in self._session.scalars(query).all()]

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
            .order_by(desc(InvestmentTransactionModel.trade_date))
            .limit(limit)
        )
        if account_id is not None:
            query = query.where(InvestmentTransactionModel.account_id == account_id)
        if start_date is not None:
            query = query.where(InvestmentTransactionModel.trade_date >= start_date)
        if end_date is not None:
            query = query.where(InvestmentTransactionModel.trade_date <= end_date)
        return [self._transaction_from_model(row) for row in self._session.scalars(query).all()]

    def list_activity_months(self, account_id: UUID | None = None) -> list[ActivityMonth]:
        month_key = func.to_char(InvestmentTransactionModel.trade_date, "YYYY-MM")
        query = select(month_key).distinct().order_by(desc(month_key))
        if account_id is not None:
            query = query.where(InvestmentTransactionModel.account_id == account_id)

        months: list[ActivityMonth] = []
        for key in self._session.scalars(query).all():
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
            by_account.setdefault(account_key, []).append((as_of.date(), Decimal(str(total_value))))

        if not by_account:
            return []

        all_dates = sorted({day for timeline in by_account.values() for day, _ in timeline})
        points: list[PerformancePoint] = []
        for day in all_dates:
            total = Decimal("0")
            included_accounts = 0
            for timeline in by_account.values():
                latest_value: Decimal | None = None
                for snap_date, snap_value in timeline:
                    if snap_date <= day:
                        latest_value = snap_value
                    else:
                        break
                if latest_value is not None:
                    total += latest_value
                    included_accounts += 1
            if included_accounts:
                points.append(PerformancePoint(date=day, value=Money(total).rounded()))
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
        )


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

    def replace_investment_data(
        self,
        connection_id: str,
        provider: str,
        result: InvestmentSyncResult,
    ) -> None:
        writer = SQLAlchemyInvestmentDataWriter(self._session)
        account_ids = writer.upsert_accounts(
            provider,
            result,
            connection_id=UUID(connection_id),
        )
        security_ids = writer.upsert_securities(provider, result)
        writer.insert_holdings(account_ids, security_ids, result)
        writer.upsert_transactions(provider, account_ids, security_ids, result)
        self._session.query(IntegrationConnectionModel).filter(
            IntegrationConnectionModel.id == UUID(connection_id)
        ).update({"last_synced_at": datetime.now(UTC), "updated_at": datetime.now(UTC)})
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
        self._writer.insert_holdings(account_ids, security_ids, result)
        self._writer.upsert_transactions(provider, account_ids, security_ids, result)
        self._writer.upsert_checking_statements(provider, account_ids, result)
        self._session.flush()
        return {
            "accounts": len(result.accounts),
            "securities": len(result.securities),
            "holdings": len(result.holdings),
            "transactions": len(result.transactions),
        }


class SQLAlchemyInvestmentDataWriter:
    def __init__(self, session: Session) -> None:
        self._session = session

    def upsert_accounts(
        self,
        provider: str,
        result: InvestmentSyncResult,
        connection_id: UUID | None,
    ) -> dict[str, UUID]:
        ids: dict[str, UUID] = {}
        for account in result.accounts:
            row = self._session.scalar(
                select(AccountModel).where(
                    AccountModel.provider == provider,
                    AccountModel.provider_account_id == account.provider_account_id,
                )
            )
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
                )
                self._session.add(row)
            else:
                row.connection_id = connection_id
                row.name = account.name
                row.mask = account.mask
                row.account_type = account.account_type
                row.institution_name = account.institution_name
                row.currency = account.currency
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
        account_ids: dict[str, UUID],
        security_ids: dict[str, UUID],
        result: InvestmentSyncResult,
    ) -> None:
        for holding in result.holdings:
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
        for transaction in result.transactions:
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
            row.updated_at = datetime.now(UTC)
