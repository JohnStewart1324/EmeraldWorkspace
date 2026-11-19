from dataclasses import dataclass, replace

from app.application.ports import (
    ConsentRequiredConnection,
    FidelityAccessProvider,
    IntegrationRepository,
    LinkToken,
)
from app.core.security import TokenCipher

_ITEM_UPDATE_REQUIRED_ERROR_CODES = {"ADDITIONAL_CONSENT_REQUIRED", "ITEM_LOGIN_REQUIRED"}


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
    warning: str | None = None
    refresh_requested: bool = False
    consent_required_connections: tuple[ConsentRequiredConnection, ...] = ()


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

    def create_update_link_token(self, connection_id: str, client_user_id: str) -> LinkToken:
        connection = self._repository.get_active_connection_by_id(
            "fidelity_access", connection_id
        )
        if connection is None:
            raise FidelityConnectionMissing("The linked account is no longer active.")
        return self._provider.create_link_token(
            client_user_id,
            access_token=self._cipher.decrypt(connection.encrypted_access_token),
        )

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

        return self._sync_connection(connection, max_accounts=max_accounts)

    def sync_all_connections(
        self,
        max_accounts: int | None = None,
        full_history: bool = False,
    ) -> SyncSummary:
        """Read and persist the data Plaid already has for every connection.

        This deliberately does not call Plaid's paid on-demand refresh
        endpoints. Plaid updates investment data on its own schedule (usually
        overnight) and announces it with HOLDINGS / INVESTMENTS_TRANSACTIONS
        webhooks, which trigger the same sync.
        """
        connections = self._repository.list_active_connections("fidelity_access")
        if not connections:
            raise FidelityConnectionMissing("No active Fidelity Access connection exists.")

        consent_required: list[ConsentRequiredConnection] = []
        summaries = []
        pending_updates: list[ConsentRequiredConnection] = []
        synced_masks: set[str] = set()
        for connection in connections:
            try:
                summaries.append(
                    self._sync_connection(
                        connection,
                        max_accounts=max_accounts,
                        full_history=full_history,
                    )
                )
                # A fresh relink can create a new Item with the same masked
                # accounts as an older Item. Once the newer Item syncs, an
                # ADDITIONAL_CONSENT_REQUIRED error from the stale Item must
                # not keep asking the user for permission they already
                # granted on the replacement connection.
                synced_masks.update(self._repository.get_connection_account_masks(connection.id))
            except Exception as exc:
                if getattr(exc, "error_code", None) not in _ITEM_UPDATE_REQUIRED_ERROR_CODES:
                    raise
                update = self._connection_requiring_update(connection, exc)
                if update is not None:
                    pending_updates.append(update)
        for update in pending_updates:
            remaining_masks = tuple(mask for mask in update.account_masks if mask not in synced_masks)
            if remaining_masks:
                consent_required.append(replace(update, account_masks=remaining_masks))
        return SyncSummary(
            accounts=sum(summary.accounts for summary in summaries),
            securities=sum(summary.securities for summary in summaries),
            holdings=sum(summary.holdings for summary in summaries),
            transactions=sum(summary.transactions for summary in summaries),
            warning=" ".join(summary.warning for summary in summaries if summary.warning) or None,
            consent_required_connections=tuple(
                connection
                for summary in summaries
                for connection in summary.consent_required_connections
            ) + tuple(consent_required),
        )

    def _connection_requiring_update(
        self, connection, exc: Exception
    ) -> ConsentRequiredConnection | None:
        account_masks = tuple(getattr(exc, "account_masks", ()) or ())
        if not account_masks:
            account_masks = self._repository.get_connection_account_masks(connection.id)
        # An active Item with no account mask is an orphaned duplicate from a
        # relink. It cannot identify a real account for the user to update;
        # do not render a misleading consent button for it.
        if not account_masks:
            return None
        return ConsentRequiredConnection(
            id=connection.id,
            institution_name=connection.institution_name,
            account_masks=account_masks,
        )

    def sync_connection_by_item_id(
        self,
        external_item_id: str,
        full_history: bool = False,
        max_accounts: int | None = None,
    ) -> SyncSummary:
        connection = self._repository.get_active_connection_by_item_id(
            "fidelity_access", external_item_id
        )
        if connection is None:
            raise FidelityConnectionMissing("No active Fidelity Access connection exists.")
        return self._sync_connection(
            connection, max_accounts=max_accounts, full_history=full_history
        )

    def _sync_connection(
        self,
        connection,
        max_accounts: int | None = None,
        full_history: bool = False,
    ) -> SyncSummary:

        access_token = self._cipher.decrypt(connection.encrypted_access_token)
        sync_result = self._provider.sync_investments(
            access_token,
            # A manual Sync is an explicit request to repair/rebuild the
            # user's imported history. Plaid's empty cursor returns the full
            # available history, and the repository upsert is idempotent.
            transactions_cursor=None if full_history else connection.transactions_cursor,
            full_history=full_history,
        )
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
            transactions_cursor=sync_result.transactions_cursor,
        )
        consent_required_connections: tuple[ConsentRequiredConnection, ...] = ()
        if sync_result.consent_required_error:
            consent_required_connections = (
                ConsentRequiredConnection(
                    id=connection.id,
                    institution_name=connection_institution,
                    account_masks=sync_result.consent_required_account_masks,
                ),
            )
        return SyncSummary(
            accounts=len(sync_result.accounts),
            securities=len(sync_result.securities),
            holdings=len(sync_result.holdings),
            transactions=len(sync_result.transactions),
            warning=sync_result.transactions_sync_warning,
            consent_required_connections=consent_required_connections,
        )

    def reset_latest_connection(self) -> None:
        connection = self._repository.get_latest_active_connection("fidelity_access")
        if connection is None:
            raise FidelityConnectionMissing("No active Fidelity Access connection exists.")
        access_token = self._cipher.decrypt(connection.encrypted_access_token)
        self._provider.remove_item(access_token)
        self._repository.delete_connection(connection.id)
