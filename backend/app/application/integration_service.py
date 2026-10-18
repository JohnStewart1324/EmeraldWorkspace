from dataclasses import dataclass

from app.application.ports import FidelityAccessProvider, IntegrationRepository, LinkToken
from app.core.security import TokenCipher


class FidelityProviderNotConfigured(RuntimeError):
    pass


class FidelityConnectionMissing(RuntimeError):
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

    def authorize(self, public_token: str) -> AuthorizationResult:
        exchange = self._provider.exchange_public_token(public_token)
        connection = self._repository.save_connection(
            provider="fidelity_access",
            institution_name=exchange.institution_name,
            encrypted_access_token=self._cipher.encrypt(exchange.access_token),
            external_item_id=exchange.external_item_id,
        )
        return AuthorizationResult(
            connection_id=connection.id,
            institution_name=connection.institution_name,
            status=connection.status,
        )

    def sync_latest_connection(self) -> SyncSummary:
        connection = self._repository.get_latest_active_connection("fidelity_access")
        if connection is None:
            raise FidelityConnectionMissing("No active Fidelity Access connection exists.")

        access_token = self._cipher.decrypt(connection.encrypted_access_token)
        sync_result = self._provider.sync_investments(access_token)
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
