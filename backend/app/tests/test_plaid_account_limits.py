from datetime import UTC, datetime
from decimal import Decimal

import pytest

from app.application.integration_service import (
    FidelityAccountLimitExceeded,
    FidelityIntegrationService,
)
from app.application.ports import (
    AccessTokenExchange,
    InvestmentSyncResult,
    StoredConnection,
    SyncedAccount,
)
from app.core.security import TokenCipher
from app.infrastructure.fidelity.plaid_provider import PlaidProviderError


def _result(*account_ids: str) -> InvestmentSyncResult:
    return InvestmentSyncResult(
        accounts=[
            SyncedAccount(
                provider_account_id=account_id,
                name=f"Account {account_id}",
                mask=account_id[-4:],
                account_type="checking",
                institution_name="Chase",
                currency="USD",
                balance_current=Decimal("100"),
            )
            for account_id in account_ids
        ],
        securities=[],
        holdings=[],
        transactions=[],
        synced_at=datetime.now(UTC),
    )


class FakeProvider:
    def __init__(self, result: InvestmentSyncResult) -> None:
        self.result = result

    def exchange_public_token(self, public_token: str) -> AccessTokenExchange:
        return AccessTokenExchange("access-token", "item", "Chase")

    def sync_investments(
        self,
        access_token: str,
        transactions_cursor: str | None = None,
        full_history: bool = False,
    ) -> InvestmentSyncResult:
        return self.result

    def remove_item(self, access_token: str) -> None:
        pass


class FakeRepository:
    def __init__(self, existing_ids: set[str], encrypted_token: str) -> None:
        self.existing_ids = existing_ids
        self.encrypted_token = encrypted_token
        self.deactivated: list[str] = []
        self.replaced = False

    def get_latest_active_connection(self, provider: str) -> StoredConnection:
        return StoredConnection("connection", provider, self.encrypted_token, "Chase", "active")

    def list_active_connections(self, provider: str) -> list[StoredConnection]:
        return [
            StoredConnection("connection-one", provider, self.encrypted_token, "Chase", "active"),
            StoredConnection(
                "connection-two", provider, self.encrypted_token, "Fidelity", "active"
            ),
        ]

    def get_active_connection_by_id(
        self, provider: str, connection_id: str
    ) -> StoredConnection | None:
        return StoredConnection(connection_id, provider, self.encrypted_token, "Chase", "active")

    def get_provider_account_ids(self, provider: str) -> set[str]:
        return self.existing_ids

    def get_connection_account_masks(self, connection_id: str) -> tuple[str, ...]:
        return {
            "connection-one": ("1111",),
            "connection-two": ("7067",),
        }.get(connection_id, ())

    def deactivate_connection(self, connection_id: str) -> None:
        self.deactivated.append(connection_id)

    def replace_investment_data(
        self,
        connection_id: str,
        provider: str,
        result: InvestmentSyncResult,
        transactions_cursor: str | None = None,
    ) -> None:
        self.replaced = True


class ConsentRequiredProvider(FakeProvider):
    def sync_investments(
        self,
        access_token: str,
        transactions_cursor: str | None = None,
        full_history: bool = False,
    ) -> InvestmentSyncResult:
        raise PlaidProviderError("ADDITIONAL_CONSENT_REQUIRED", "Consent is required.")


class LoginRequiredProvider(FakeProvider):
    def sync_investments(
        self,
        access_token: str,
        transactions_cursor: str | None = None,
        full_history: bool = False,
    ) -> InvestmentSyncResult:
        raise PlaidProviderError("ITEM_LOGIN_REQUIRED", "Update your bank login.")


class ReplacementProvider(FakeProvider):
    def __init__(self, result: InvestmentSyncResult) -> None:
        super().__init__(result)
        self.calls = 0

    def sync_investments(
        self,
        access_token: str,
        transactions_cursor: str | None = None,
        full_history: bool = False,
    ) -> InvestmentSyncResult:
        self.calls += 1
        if self.calls == 1:
            return self.result
        raise PlaidProviderError("ADDITIONAL_CONSENT_REQUIRED", "Consent is required.")


def test_sync_allows_existing_accounts_at_the_plan_limit() -> None:
    cipher = TokenCipher("test-secret")
    repository = FakeRepository({"one", "two"}, cipher.encrypt("access-token"))
    service = FidelityIntegrationService(
        FakeProvider(_result("one", "two")), repository, cipher
    )

    summary = service.sync_latest_connection(max_accounts=2)

    assert summary.accounts == 2
    assert repository.replaced is True
    assert repository.deactivated == []


def test_sync_rejects_new_accounts_over_the_plan_limit_without_replacing_data() -> None:
    cipher = TokenCipher("test-secret")
    repository = FakeRepository({"one", "two"}, cipher.encrypt("access-token"))
    service = FidelityIntegrationService(
        FakeProvider(_result("one", "two", "three")), repository, cipher
    )

    with pytest.raises(FidelityAccountLimitExceeded, match="up to 2 Plaid accounts"):
        service.sync_latest_connection(max_accounts=2)

    assert repository.deactivated == ["connection"]
    assert repository.replaced is False


def test_sync_all_connections_combines_every_linked_item() -> None:
    cipher = TokenCipher("test-secret")
    repository = FakeRepository({"one", "two"}, cipher.encrypt("access-token"))
    service = FidelityIntegrationService(
        FakeProvider(_result("one", "two")), repository, cipher
    )

    summary = service.sync_all_connections(max_accounts=2)

    assert summary.accounts == 4
    assert summary.refresh_requested is False


def test_sync_reads_available_data_without_paid_refresh_endpoints() -> None:
    cipher = TokenCipher("test-secret")
    repository = FakeRepository({"one", "two"}, cipher.encrypt("access-token"))
    provider = FakeProvider(_result("one", "two"))
    service = FidelityIntegrationService(provider, repository, cipher)

    summary = service.sync_all_connections(max_accounts=2)

    assert not hasattr(provider, "request_refresh")
    assert summary.accounts == 4
    assert repository.replaced is True


def test_sync_reports_the_exact_connections_requiring_additional_consent() -> None:
    cipher = TokenCipher("test-secret")
    repository = FakeRepository({"one", "two"}, cipher.encrypt("access-token"))
    service = FidelityIntegrationService(
        ConsentRequiredProvider(_result("one", "two")), repository, cipher
    )

    summary = service.sync_all_connections(max_accounts=2)

    assert [connection.id for connection in summary.consent_required_connections] == [
        "connection-one",
        "connection-two",
    ]
    assert [connection.account_masks for connection in summary.consent_required_connections] == [
        ("1111",),
        ("7067",),
    ]


def test_sync_reports_the_exact_connections_requiring_login_update() -> None:
    cipher = TokenCipher("test-secret")
    repository = FakeRepository({"one", "two"}, cipher.encrypt("access-token"))
    service = FidelityIntegrationService(
        LoginRequiredProvider(_result("one", "two")), repository, cipher
    )

    summary = service.sync_all_connections(max_accounts=2)

    assert [connection.id for connection in summary.consent_required_connections] == [
        "connection-one",
        "connection-two",
    ]


def test_orphaned_duplicate_without_account_mask_is_not_rendered_for_consent() -> None:
    cipher = TokenCipher("test-secret")
    repository = FakeRepository({"one", "two"}, cipher.encrypt("access-token"))
    repository.get_connection_account_masks = lambda connection_id: (
        () if connection_id == "connection-one" else ("7067",)
    )
    service = FidelityIntegrationService(
        ConsentRequiredProvider(_result("one", "two")), repository, cipher
    )

    summary = service.sync_all_connections(max_accounts=2)

    assert [connection.id for connection in summary.consent_required_connections] == [
        "connection-two"
    ]


def test_relinked_account_suppresses_stale_item_consent_prompt() -> None:
    cipher = TokenCipher("test-secret")
    repository = FakeRepository({"7067"}, cipher.encrypt("access-token"))
    repository.get_connection_account_masks = lambda connection_id: ("7067",)
    service = FidelityIntegrationService(
        ReplacementProvider(_result("7067")), repository, cipher
    )

    summary = service.sync_all_connections(max_accounts=2)

    assert summary.accounts == 1
    assert summary.consent_required_connections == ()
