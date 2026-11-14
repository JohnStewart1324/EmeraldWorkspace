from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Protocol


@dataclass(frozen=True)
class LinkToken:
    token: str
    expiration: datetime | None


@dataclass(frozen=True)
class ConsentRequiredConnection:
    id: str
    institution_name: str
    account_masks: tuple[str, ...] = ()


@dataclass(frozen=True)
class AccessTokenExchange:
    access_token: str
    external_item_id: str | None
    institution_name: str


@dataclass(frozen=True)
class SyncedAccount:
    provider_account_id: str
    name: str
    mask: str | None
    account_type: str
    institution_name: str
    currency: str
    balance_current: Decimal = Decimal("0")
    credit_limit: Decimal | None = None
    liability_details: dict[str, Any] | None = None


@dataclass(frozen=True)
class SyncedSecurity:
    provider_security_id: str
    symbol: str
    name: str
    security_type: str
    currency: str
    cusip: str | None = None
    isin: str | None = None


@dataclass(frozen=True)
class SyncedHolding:
    provider_account_id: str
    provider_security_id: str
    quantity: Decimal
    cost_basis: Decimal
    market_value: Decimal
    price: Decimal
    as_of: datetime
    daily_gain_loss: Decimal | None = None
    daily_gain_loss_percent: Decimal | None = None


@dataclass(frozen=True)
class SyncedCheckingStatement:
    source_file_name: str
    provider_account_id: str
    period_start: date
    period_end: date
    beginning_balance: Decimal
    ending_balance: Decimal
    transaction_count: int
    transaction_net: Decimal
    minimum_payment: Decimal | None = None


@dataclass(frozen=True)
class SyncedTransaction:
    provider_transaction_id: str
    provider_account_id: str
    provider_security_id: str | None
    transaction_type: str
    category: str | None
    trade_date: date
    settle_date: date | None
    quantity: Decimal | None
    price: Decimal | None
    amount: Decimal
    fees: Decimal
    description: str


@dataclass(frozen=True)
class InvestmentSyncResult:
    accounts: list[SyncedAccount]
    securities: list[SyncedSecurity]
    holdings: list[SyncedHolding]
    transactions: list[SyncedTransaction]
    synced_at: datetime
    statements: tuple[SyncedCheckingStatement, ...] = ()
    transactions_cursor: str | None = None
    transactions_sync_warning: str | None = None
    removed_transaction_ids: tuple[str, ...] = ()
    consent_required_error: str | None = None
    consent_required_account_masks: tuple[str, ...] = ()


@dataclass(frozen=True)
class StoredConnection:
    id: str
    provider: str
    encrypted_access_token: str
    institution_name: str
    status: str
    transactions_cursor: str | None = None


class FidelityAccessProvider(Protocol):
    def create_link_token(
        self, client_user_id: str, access_token: str | None = None
    ) -> LinkToken:
        ...

    def exchange_public_token(self, public_token: str) -> AccessTokenExchange:
        ...

    def remove_item(self, access_token: str) -> None:
        ...

    def sync_investments(
        self,
        access_token: str,
        transactions_cursor: str | None = None,
        full_history: bool = False,
    ) -> InvestmentSyncResult:
        ...


class IntegrationRepository(Protocol):
    def save_connection(
        self,
        provider: str,
        institution_name: str,
        encrypted_access_token: str,
        external_item_id: str | None,
    ) -> StoredConnection:
        ...

    def get_latest_active_connection(self, provider: str) -> StoredConnection | None:
        ...

    def list_active_connections(self, provider: str) -> list[StoredConnection]:
        ...

    def get_active_connection_by_item_id(
        self, provider: str, external_item_id: str
    ) -> StoredConnection | None:
        ...

    def get_active_connection_by_id(
        self, provider: str, connection_id: str
    ) -> StoredConnection | None:
        ...

    def get_provider_account_ids(self, provider: str) -> set[str]:
        ...

    def get_connection_account_masks(self, connection_id: str) -> tuple[str, ...]:
        ...

    def deactivate_connection(self, connection_id: str) -> None:
        ...

    def delete_connection(self, connection_id: str) -> None:
        ...

    def replace_investment_data(
        self,
        connection_id: str,
        provider: str,
        result: InvestmentSyncResult,
        transactions_cursor: str | None = None,
    ) -> None:
        ...
