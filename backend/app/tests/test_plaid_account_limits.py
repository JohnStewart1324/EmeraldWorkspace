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

    def sync_investments(self, access_token: str) -> InvestmentSyncResult:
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

    def get_provider_account_ids(self, provider: str) -> set[str]:
        return self.existing_ids

    def deactivate_connection(self, connection_id: str) -> None:
        self.deactivated.append(connection_id)

    def replace_investment_data(
        self, connection_id: str, provider: str, result: InvestmentSyncResult
    ) -> None:
        self.replaced = True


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
