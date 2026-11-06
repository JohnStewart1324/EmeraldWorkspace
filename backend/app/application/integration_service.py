from dataclasses import dataclass, replace

from app.application.ports import FidelityAccessProvider, IntegrationRepository, LinkToken
from app.core.security import TokenCipher


class FidelityProviderNotConfigured(RuntimeError):
    pass


class FidelityConnectionMissing(RuntimeError):
    pass


class FidelityAccountLimitExceeded(RuntimeError):
    pass


@dataclass(frozen=True)
class AuthorizationResult:
    connection_id: str
    institution_name: str
    status: str


@dataclass(frozen=True)
class SyncSummary:
    accounts: int
    securities: int
    holdings: int
    transactions: int


class FidelityIntegrationService:
    def __init__(
        self,
        provider: FidelityAccessProvider,
        repository: IntegrationRepository,
        cipher: TokenCipher,
    ) -> None:
        self._provider = provider
        self._repository = repository
        self._cipher = cipher

    def create_link_token(self, client_user_id: str) -> LinkToken:
        return self._provider.create_link_token(client_user_id)

    def authorize(
        self, public_token: str, institution_name: str | None = None
    ) -> AuthorizationResult:
        exchange = self._provider.exchange_public_token(public_token)
        resolved_institution_name = (institution_name or "").strip() or exchange.institution_name
        connection = self._repository.save_connection(
            provider="fidelity_access",
            institution_name=resolved_institution_name,
            encrypted_access_token=self._cipher.encrypt(exchange.access_token),
            external_item_id=exchange.external_item_id,
        )
        return AuthorizationResult(
            connection_id=connection.id,
            institution_name=resolved_institution_name,
            status=connection.status,
        )

    def sync_latest_connection(self, max_accounts: int | None = None) -> SyncSummary:
        connection = self._repository.get_latest_active_connection("fidelity_access")
        if connection is None:
            raise FidelityConnectionMissing("No active Fidelity Access connection exists.")

        access_token = self._cipher.decrypt(connection.encrypted_access_token)
        sync_result = self._provider.sync_investments(access_token)
        # Plaid's institution lookup can intermittently return its generic
        # fallback. Preserve the institution name captured during Link rather
        # than replacing a useful name with "Linked institution" on sync.
        connection_institution = connection.institution_name.strip()
        if connection_institution and connection_institution.lower() != "linked institution":
            sync_result = replace(
                sync_result,
                accounts=[
                    replace(account, institution_name=connection_institution)
                    for account in sync_result.accounts
                ],
            )
        if max_accounts is not None:
            existing_account_ids = self._repository.get_provider_account_ids("fidelity_access")
            incoming_account_ids = {account.provider_account_id for account in sync_result.accounts}
            new_account_count = len(incoming_account_ids - existing_account_ids)
            if len(existing_account_ids) + new_account_count > max_accounts:
                # Do not let a rejected connection become the latest active
                # connection and prevent existing accounts from syncing.
                self._repository.deactivate_connection(connection.id)
                raise FidelityAccountLimitExceeded(
                    f"This plan allows up to {max_accounts} Plaid accounts. Upgrade to add more."
                )
        self._repository.replace_investment_data(
            connection_id=connection.id,
            provider="fidelity_access",
            result=sync_result,
        )
        return SyncSummary(
            accounts=len(sync_result.accounts),
            securities=len(sync_result.securities),
            holdings=len(sync_result.holdings),
            transactions=len(sync_result.transactions),
        )

    def reset_latest_connection(self) -> None:
        connection = self._repository.get_latest_active_connection("fidelity_access")
        if connection is None:
            raise FidelityConnectionMissing("No active Fidelity Access connection exists.")
        access_token = self._cipher.decrypt(connection.encrypted_access_token)
        self._provider.remove_item(access_token)
        self._repository.delete_connection(connection.id)
