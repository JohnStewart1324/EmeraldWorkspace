import hashlib
import hmac
import logging
import time
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import httpx
import jwt

from app.application.integration_service import FidelityProviderNotConfigured
from app.application.ports import (
    AccessTokenExchange,
    InvestmentSyncResult,
    LinkToken,
    SyncedAccount,
    SyncedHolding,
    SyncedSecurity,
    SyncedTransaction,
)
from app.core.time import eastern_date
from app.core.config import Settings
from app.domain.accounts.entities import normalize_account_type


_LOGGER = logging.getLogger("emerald.plaid")

# Errors caused by the operator's Plaid Dashboard configuration. Retrying cannot
# succeed, so tell the user plainly instead of suggesting a retry.
_CONFIGURATION_ERROR_MESSAGES = {
    "INVALID_LINK_CUSTOMIZATION": (
        "New Plaid connections are temporarily unavailable while Emerald's Plaid "
        "setup is completed. Existing connections are unaffected, and you can "
        "upload statement files in the meantime."
    ),
}


class PlaidProviderError(RuntimeError):
    """A safe, user-facing Plaid API failure without exposing credentials."""

    def __init__(self, error_code: str, display_message: str) -> None:
        super().__init__(display_message)
        self.error_code = error_code
        self.display_message = display_message
        self.account_masks: tuple[str, ...] = ()


class PlaidFidelityAccessProvider:
    """Adapter for Fidelity Access through Plaid Investments."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def create_link_token(
        self, client_user_id: str, access_token: str | None = None
    ) -> LinkToken:
        self._ensure_configured()
        client_id, secret = self._settings.resolved_plaid_credentials
        payload: dict[str, Any] = {
            "client_id": client_id,
            "secret": secret,
            "client_name": self._settings.app_name,
            "country_codes": self._settings.plaid_country_codes,
            "language": "en",
            "user": {"client_user_id": client_user_id},
        }
        configured_additional = list(
            getattr(self._settings, "plaid_additional_consented_products", [])
        )
        if access_token:
            payload["access_token"] = access_token
            payload["products"] = []
            if configured_additional:
                # Existing Items may have been created before Investments was
                # promoted to a required product. Always request it in update
                # mode so their activity/holdings consent can be upgraded.
                payload["additional_consented_products"] = configured_additional
        else:
            payload["products"] = self._settings.plaid_products
            additional = [
                product for product in configured_additional
                if product not in self._settings.plaid_products
            ]
            if additional:
                # These products are consented during Link but should not be
                # hard requirements that exclude institutions which do not
                # support investments or liabilities. They are fetched after
                # linking when the corresponding endpoint is called.
                payload["additional_consented_products"] = additional
            if "transactions" in self._settings.plaid_products:
                # Request Plaid's maximum initial transaction history window. This
                # must be nested under the Transactions product configuration.
                payload["transactions"] = {"days_requested": 730}

        customization = str(getattr(self._settings, "plaid_link_customization_name", "")).strip()
        # Plaid's built-in/default customization is not a valid named
        # customization for this integration. Omit it rather than allowing a
        # stale environment setting to trigger INVALID_LINK_CUSTOMIZATION.
        if customization and customization.lower() != "default":
            payload["link_customization_name"] = customization
        webhook_url = getattr(self._settings, "plaid_webhook_url", "")
        if webhook_url:
            payload["webhook"] = webhook_url
        data = self._post("/link/token/create", payload)
        expiration = _parse_datetime(data.get("expiration"))
        return LinkToken(token=data["link_token"], expiration=expiration)

    def exchange_public_token(self, public_token: str) -> AccessTokenExchange:
        self._ensure_configured()
        client_id, secret = self._settings.resolved_plaid_credentials
        data = self._post(
            "/item/public_token/exchange",
            {
                "client_id": client_id,
                "secret": secret,
                "public_token": public_token,
            },
        )
        institution_name = self._institution_name(data["access_token"])
        return AccessTokenExchange(
            access_token=data["access_token"],
            external_item_id=data.get("item_id"),
            institution_name=institution_name,
        )

    def remove_item(self, access_token: str) -> None:
        self._ensure_configured()
        client_id, secret = self._settings.resolved_plaid_credentials
        self._post(
            "/item/remove",
            {"client_id": client_id, "secret": secret, "access_token": access_token},
        )

    def sync_investments(
        self,
        access_token: str,
        transactions_cursor: str | None = None,
        full_history: bool = False,
    ) -> InvestmentSyncResult:
        self._ensure_configured()
        client_id, secret = self._settings.resolved_plaid_credentials
        credentials = {
            "client_id": client_id,
            "secret": secret,
            "access_token": access_token,
        }
        webhook_warning = self._configure_webhook(credentials)
        accounts_data = self._post("/accounts/get", credentials)
        institution_name = self._institution_name(access_token)

        # An Item can contain checking accounts, investment accounts, or both.
        # Fetch investment data only when the Item exposes an investment account;
        # checking-only Items must still sync successfully.
        account_rows = accounts_data.get("accounts", [])
        liability_details = self._sync_liabilities(credentials, account_rows)
        has_investments = any(
            str(account.get("type") or "").lower() in {"investment", "brokerage"}
            for account in account_rows
        )
        holdings_data: dict[str, Any] = {"accounts": account_rows, "holdings": [], "securities": []}
        investment_transactions: dict[str, Any] = {"investment_transactions": []}
        investment_consent_error: str | None = None
        investment_consent_masks: tuple[str, ...] = ()
        investment_warning: str | None = None
        if has_investments:
            try:
                # /item/get does not reliably expose the complete set of
                # additional-consented products for every Item. Let the
                # product endpoint make the authoritative decision instead of
                # silently skipping brokerage holdings.
                holdings_data = self._post("/investments/holdings/get", credentials)
                holdings_data["accounts"] = account_rows
            except (httpx.HTTPError, PlaidProviderError) as exc:
                if _requires_plaid_item_update(exc):
                    _attach_account_masks(exc, account_rows)
                    investment_consent_error = exc.error_code
                    investment_consent_masks = exc.account_masks
                # Keep the accounts visible when an institution does not expose
                # investment data even though accounts/get succeeded.
                holdings_data = {"accounts": account_rows, "holdings": [], "securities": []}
            else:
                try:
                    investment_transactions = self._sync_investment_transactions(
                        credentials, full_history=full_history
                    )
                except (httpx.HTTPError, PlaidProviderError) as exc:
                    # Investment positions remain valid even if the separate
                    # investment-transaction endpoint needs consent or is
                    # temporarily unavailable.
                    if _requires_plaid_item_update(exc):
                        _attach_account_masks(exc, account_rows)
                        investment_consent_error = exc.error_code
                        investment_consent_masks = exc.account_masks
                    else:
                        investment_warning = _refresh_warning("investment transactions", exc)

        try:
            checking_transactions = self._sync_checking_transactions(
                credentials, transactions_cursor=transactions_cursor
            )
        except httpx.HTTPError as exc:
            # Do not discard holdings already fetched above when a transient
            # network failure interrupts the checking transaction request.
            checking_transactions = {
                "added": [],
                "removed_transaction_ids": [],
                "next_cursor": transactions_cursor,
                "refresh_warning": _refresh_warning("checking transactions", exc),
            }
        except (httpx.HTTPStatusError, PlaidProviderError) as exc:
            # /accounts/get already returned Plaid's masked account suffixes.
            # Preserve them when Transactions consent is the failing product
            # so the update-mode action can identify the correct account.
            if _requires_plaid_item_update(exc):
                _attach_account_masks(exc, account_rows)
                raise
            raise
        result = self._normalize(
            holdings_data,
            investment_transactions,
            checking_transactions,
            institution_name,
            liability_details,
            refresh_warning=" ".join(
                warning for warning in (webhook_warning, investment_warning) if warning
            ) or None,
        )
        return replace(
            result,
            consent_required_error=investment_consent_error,
            consent_required_account_masks=investment_consent_masks,
        )

    def _consented_products(self, credentials: dict[str, str]) -> set[str] | None:
        """Return products authorized on an Item when Plaid exposes them."""
        try:
            response = self._post("/item/get", credentials)
        except (httpx.HTTPError, PlaidProviderError):
            return None
        item = response.get("item") or {}
        product_fields = [item.get("products"), item.get("consented_products")]
        if not any(isinstance(value, list) for value in product_fields):
            return None
        return {
            str(product).strip().lower()
            for value in product_fields
            if isinstance(value, list)
            for product in value
        }

    def _configure_webhook(self, credentials: dict[str, str]) -> str | None:
        webhook_url = str(getattr(self._settings, "plaid_webhook_url", "")).strip()
        if not webhook_url:
            return "Plaid webhook URL is not configured; fresh data cannot be delivered automatically."
        try:
            self._post("/item/webhook/update", {**credentials, "webhook": webhook_url})
        except (httpx.HTTPError, PlaidProviderError) as exc:
            return _refresh_warning("webhook settings", exc)
        return None

    def verify_webhook(self, body: bytes, token: str) -> dict[str, Any]:
        """Verify Plaid's signed webhook before using its item_id trigger."""
        header = jwt.get_unverified_header(token)
        key_id = header.get("kid")
        if header.get("alg") != "ES256" or not key_id:
            raise PlaidProviderError("INVALID_WEBHOOK", "Invalid Plaid webhook signature.")
        client_id, secret = self._settings.resolved_plaid_credentials
        key_response = self._post(
            "/webhook_verification_key/get",
            {"client_id": client_id, "secret": secret, "key_id": key_id},
        )
        key = jwt.PyJWK.from_dict(key_response["key"]).key
        claims = jwt.decode(token, key, algorithms=["ES256"])
        issued_at = int(claims.get("iat", 0))
        if abs(time.time() - issued_at) > 300:
            raise PlaidProviderError("STALE_WEBHOOK", "Plaid webhook signature is stale.")
        expected_hash = hashlib.sha256(body).hexdigest()
        if not hmac.compare_digest(str(claims.get("request_body_sha256", "")), expected_hash):
            raise PlaidProviderError("INVALID_WEBHOOK", "Invalid Plaid webhook body.")
        return claims

    def _sync_checking_transactions(
        self,
        credentials: dict[str, str],
        transactions_cursor: str | None = None,
    ) -> dict[str, Any]:
        if "transactions" not in self._settings.plaid_products:
            return {"added": [], "next_cursor": transactions_cursor}
        cursor = transactions_cursor or ""
        transactions: list[dict[str, Any]] = []
        removed_transaction_ids: list[str] = []
        next_cursor = cursor
        while True:
            response = self._post(
                "/transactions/sync",
                {**credentials, "cursor": cursor, "count": 500},
            )
            transactions.extend(response.get("added", []))
            transactions.extend(response.get("modified", []))
            removed_transaction_ids.extend(
                str(transaction["transaction_id"])
                for transaction in response.get("removed", [])
                if transaction.get("transaction_id")
            )
            next_cursor = response.get("next_cursor") or cursor
            if not response.get("has_more"):
                break
            if not next_cursor or next_cursor == cursor:
                break
            cursor = next_cursor
        return {
            "added": transactions,
            "next_cursor": next_cursor,
            "removed_transaction_ids": removed_transaction_ids,
        }

    def get_recurring_outflow_streams(
        self, access_token: str, account_ids: list[str]
    ) -> list[dict[str, Any]]:
        """Return Plaid's recurring expense streams for the requested accounts."""
        self._ensure_configured()
        client_id, secret = self._settings.resolved_plaid_credentials
        response = self._post(
            "/transactions/recurring/get",
            {
                "client_id": client_id,
                "secret": secret,
                "access_token": access_token,
                "account_ids": account_ids,
            },
        )
        streams = response.get("outflow_streams", [])
        return [stream for stream in streams if isinstance(stream, dict)]

    def _institution_name(self, access_token: str) -> str:
        try:
            item = self._post("/item/get", {
                "client_id": self._settings.resolved_plaid_client_id,
                "secret": self._settings.resolved_plaid_secret,
                "access_token": access_token,
            }).get("item", {})
            institution_id = item.get("institution_id") if isinstance(item, dict) else None
            if institution_id:
                institution = self._post("/institutions/get", {
                    "client_id": self._settings.resolved_plaid_client_id,
                    "secret": self._settings.resolved_plaid_secret,
                    "institution_id": institution_id,
                    "country_codes": self._settings.plaid_country_codes,
                }).get("institution", {})
                if isinstance(institution, dict) and institution.get("name"):
                    return str(institution["name"])
        except (httpx.HTTPError, PlaidProviderError, KeyError, TypeError):
            pass
        return "Linked institution"

    def _post(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        # Investment transaction initialization can take 1–2 minutes after a
        # fresh Link session. This runs in the detached sync worker, so it must
        # be allowed to finish instead of silently persisting holdings without
        # the activity feed after a short client timeout.
        timeout = 180 if path == "/investments/transactions/get" else 30
        with httpx.Client(base_url=self._settings.plaid_base_url, timeout=timeout) as client:
            try:
                response = client.post(path, json=payload)
                response.raise_for_status()
            except httpx.HTTPStatusError as exc:
                try:
                    body = exc.response.json()
                except ValueError:
                    body = {}
                error_code = str(body.get("error_code") or "PLAID_REQUEST_FAILED")
                # Plaid's error_message explains configuration problems (for
                # example a missing Dashboard setting) and contains no request
                # credentials. Log it for operators; never log the payload.
                _LOGGER.warning(
                    "plaid_request_failed path=%s status=%s error_type=%s error_code=%s request_id=%s error_message=%s",
                    path,
                    exc.response.status_code,
                    body.get("error_type"),
                    error_code,
                    body.get("request_id"),
                    body.get("error_message"),
                )
                display_message = str(
                    body.get("display_message")
                    or _CONFIGURATION_ERROR_MESSAGES.get(error_code)
                    or f"Plaid could not complete the request ({error_code}). Please retry."
                )
                raise PlaidProviderError(error_code, display_message) from exc
            return response.json()

    def _ensure_configured(self) -> None:
        if not self._settings.plaid_configured:
            raise FidelityProviderNotConfigured(
                "Plaid credentials are required before Fidelity Access can be authorized."
            )

    def _normalize(
        self,
        holdings_data: dict[str, Any],
        transactions_data: dict[str, Any],
        checking_transactions: dict[str, Any],
        institution_name: str,
        liability_details: dict[str, dict[str, Any]],
        refresh_warning: str | None = None,
    ) -> InvestmentSyncResult:
        accounts = [
            SyncedAccount(
                provider_account_id=account["account_id"],
                name=account.get("name") or account.get("official_name") or "Linked account",
                mask=account.get("mask"),
                account_type=_normalize_account_type(account.get("subtype"), account.get("type")),
                institution_name=institution_name,
                currency=account.get("balances", {}).get("iso_currency_code") or "USD",
                balance_current=_pending_adjusted_balance(account),
                credit_limit=_decimal_or_none(account.get("balances", {}).get("limit")),
                liability_details=liability_details.get(account.get("account_id", "")),
            )
            for account in holdings_data.get("accounts", [])
        ]

        security_lookup = {
            security["security_id"]: security
            for security in holdings_data.get("securities", [])
            if security.get("security_id")
        }
        for security in transactions_data.get("securities", []):
            security_id = security.get("security_id")
            if security_id and security_id not in security_lookup:
                security_lookup[security_id] = security
        synced_at = datetime.now(UTC)

        holdings = [
            _holding_from_plaid(
                holding,
                security_lookup=security_lookup,
                as_of=synced_at,
            )
            for holding in holdings_data.get("holdings", [])
            if holding.get("account_id") and holding.get("security_id")
        ]

        cash_symbols = {"SPAXX", "FDRXX", "FCASH", "CORE", "CASH", "VMFXX", "SPRXX", "VMMXX", "FZDXX"}
        for account in accounts:
            if account.account_type in {"checking", "savings", "money_market", "credit", "credit_card"}:
                continue
            source_account = next(
                (source for source in holdings_data.get("accounts", []) if source.get("account_id") == account.provider_account_id),
                {},
            )
            available_cash = _decimal_or_none((source_account.get("balances") or {}).get("available"))
            if available_cash is None or available_cash <= 0:
                continue
            account_holdings = [holding for holding in holdings if holding.provider_account_id == account.provider_account_id]
            has_cash_holding = any(
                (security_lookup.get(holding.provider_security_id, {}).get("ticker_symbol") or "").rstrip("*").upper() in cash_symbols
                or str(security_lookup.get(holding.provider_security_id, {}).get("type") or "").strip().lower().replace("-", "_") in {"cash", "money_market", "money market debt"}
                or bool(security_lookup.get(holding.provider_security_id, {}).get("is_cash_equivalent"))
                for holding in account_holdings
            )
            if has_cash_holding:
                continue
            cash_security = next(
                (
                    security for security in security_lookup.values()
                    if (security.get("ticker_symbol") or "").rstrip("*").upper() in cash_symbols
                    or bool(security.get("is_cash_equivalent"))
                ),
                None,
            )
            cash_security_id = str((cash_security or {}).get("security_id") or f"{account.provider_account_id}:cash")
            if cash_security_id not in security_lookup:
                security_lookup[cash_security_id] = {
                    "security_id": cash_security_id,
                    "ticker_symbol": "CASH",
                    "name": "Cash balance",
                    "type": "cash",
                    "iso_currency_code": account.currency,
                }
            holdings.append(
                SyncedHolding(
                    provider_account_id=account.provider_account_id,
                    provider_security_id=cash_security_id,
                    quantity=available_cash,
                    cost_basis=available_cash,
                    market_value=available_cash,
                    price=Decimal("1"),
                    as_of=synced_at,
                )
            )

        securities = [self._security_from_plaid(security) for security in security_lookup.values()]

        transactions = [
            self._transaction_from_plaid(transaction)
            for transaction in transactions_data.get("investment_transactions", [])
        ]
        transactions.extend(
            self._checking_transaction_from_plaid(transaction)
            for transaction in checking_transactions.get("added", [])
        )

        return InvestmentSyncResult(
            accounts=accounts,
            securities=securities,
            holdings=holdings,
            transactions=transactions,
            synced_at=synced_at,
            transactions_cursor=checking_transactions.get("next_cursor"),
            transactions_sync_warning=" ".join(
                warning
                for warning in (
                    refresh_warning,
                    checking_transactions.get("refresh_warning"),
                )
                if warning
            ) or None,
            removed_transaction_ids=tuple(checking_transactions.get("removed_transaction_ids", [])),
        )

    def _sync_liabilities(
        self, credentials: dict[str, str], account_rows: list[dict[str, Any]]
    ) -> dict[str, dict[str, Any]]:
        if "liabilities" not in getattr(self._settings, "plaid_additional_consented_products", []):
            return {}
        if not any(str(account.get("type") or "").lower() in {"credit", "loan"} for account in account_rows):
            return {}
        try:
            response = self._post("/liabilities/get", credentials)
        except (httpx.HTTPError, PlaidProviderError):
            return {}
        result: dict[str, dict[str, Any]] = {}
        for section_name in ("credit", "mortgage", "student", "loan", "line_of_credit"):
            for item in response.get("liabilities", {}).get(section_name, []) or []:
                account_id = item.get("account_id")
                if account_id:
                    result[str(account_id)] = {
                        "kind": section_name,
                        "details": _json_safe(item),
                    }
        return result

    def _sync_investment_transactions(
        self, credentials: dict[str, str], full_history: bool = False
    ) -> dict[str, Any]:
        """Fetch the complete Plaid investment transaction window.

        Plaid paginates this endpoint.  The old implementation accepted the
        default first page, which made reconstructed history silently omit
        older trades whenever an account had more than the default page size.
        """
        start_date = (eastern_date() - timedelta(days=730)).isoformat()
        end_date = eastern_date().isoformat()
        all_transactions: list[dict[str, Any]] = []
        all_securities: list[dict[str, Any]] = []
        offset = 0
        page_size = 500
        while True:
            response = self._post(
                "/investments/transactions/get",
                {
                    **credentials,
                    "start_date": start_date,
                    "end_date": end_date,
                    "options": {
                        "count": page_size,
                        "offset": offset,
                        # The first post-Link request may need the asynchronous
                        # extraction flow. Once the historical-ready webhook (or
                        # an explicit repair sync) is being handled, use a
                        # synchronous read so Plaid returns the prepared history.
                        "async_update": not full_history,
                    },
                },
            )
            page = response.get("investment_transactions", [])
            all_transactions.extend(page)
            all_securities.extend(response.get("securities", []))
            total = int(response.get("total_investment_transactions") or len(all_transactions))
            if not page or len(all_transactions) >= total:
                break
            offset += len(page)
        return {
            "investment_transactions": all_transactions,
            "securities": all_securities,
        }

    @staticmethod
    def _security_from_plaid(security: dict[str, Any]) -> SyncedSecurity:
        ticker = security.get("ticker_symbol") or security.get("proxy_security_id") or "UNKNOWN"
        return SyncedSecurity(
            provider_security_id=security["security_id"],
            symbol=ticker,
            name=security.get("name") or ticker,
            security_type=security.get("type") or "unknown",
            currency=security.get("iso_currency_code") or "USD",
            cusip=security.get("cusip"),
            isin=security.get("isin"),
        )

    @staticmethod
    def _transaction_from_plaid(transaction: dict[str, Any]) -> SyncedTransaction:
        fees = transaction.get("fees")
        fee_amount = Decimal("0")
        if isinstance(fees, list):
            fee_amount = sum((_decimal(fee.get("amount")) for fee in fees), Decimal("0"))
        return SyncedTransaction(
            provider_transaction_id=transaction["investment_transaction_id"],
            provider_account_id=transaction["account_id"],
            provider_security_id=transaction.get("security_id"),
            # The subtype ("qualified dividend", "interest", "dividend
            # reinvestment") is the specific activity; the type is only its
            # broad class ("cash", "buy"). Keep the more precise value.
            transaction_type=normalize_account_type(
                str(transaction.get("subtype") or transaction.get("type") or "unknown")
            ),
            category=None,
            trade_date=_parse_date(transaction.get("date")) or eastern_date(),
            settle_date=_parse_date(transaction.get("settle_date")),
            quantity=_decimal_or_none(transaction.get("quantity")),
            price=_decimal_or_none(transaction.get("price")),
            amount=_decimal(transaction.get("amount")),
            fees=fee_amount,
            description=transaction.get("name")
            or transaction.get("subtype")
            or "Investment transaction",
        )

    @staticmethod
    def _checking_transaction_from_plaid(transaction: dict[str, Any]) -> SyncedTransaction:
        amount = _decimal(transaction.get("amount"))
        # Plaid represents money out as positive and money in as negative;
        # Emerald's transaction ledger uses the opposite sign convention.
        return SyncedTransaction(
            provider_transaction_id=transaction["transaction_id"],
            provider_account_id=transaction["account_id"],
            provider_security_id=None,
            transaction_type=transaction.get("transaction_code") or _first_category(transaction),
            category=(transaction.get("personal_finance_category") or {}).get("primary"),
            trade_date=_parse_date(transaction.get("date")) or eastern_date(),
            settle_date=_parse_date(transaction.get("authorized_date")),
            quantity=None,
            price=None,
            amount=-amount,
            fees=Decimal("0"),
            description=transaction.get("merchant_name") or transaction.get("name") or "Checking transaction",
        )


def _refresh_warning(kind: str, exc: Exception) -> str:
    if isinstance(exc, PlaidProviderError):
        return (
            f"Plaid {kind} were unavailable ({exc.error_code}); "
            "the latest data Plaid already had was loaded."
        )
    return f"Plaid {kind} were unavailable; the latest data Plaid already had was loaded."


def _requires_plaid_item_update(exc: Exception) -> bool:
    """Surface Item states that Link update mode—not a retry—can resolve."""
    return isinstance(exc, PlaidProviderError) and exc.error_code in {
        "ADDITIONAL_CONSENT_REQUIRED",
        "ITEM_LOGIN_REQUIRED",
    }


def _attach_account_masks(exc: Exception, accounts: list[dict[str, Any]]) -> None:
    if not isinstance(exc, PlaidProviderError):
        return
    exc.account_masks = tuple(
        dict.fromkeys(str(account["mask"]) for account in accounts if account.get("mask"))
    )


def _decimal(value: Any) -> Decimal:
    if value is None:
        return Decimal("0")
    return Decimal(str(value))


def _normalize_account_type(subtype: Any, account_type: Any) -> str:
    # Plaid subtypes contain spaces ("credit card", "money market").
    normalized = normalize_account_type(str(subtype or account_type or "brokerage"))
    if normalized in {"checking", "savings", "credit", "credit_card", "money_market"}:
        return normalized
    if normalized in {"roth", "roth_ira"}:
        return "roth_ira"
    if normalized in {"ira", "traditional_ira", "sep_ira", "simple_ira"}:
        return "ira"
    return normalized


def _pending_adjusted_balance(account: dict[str, Any]) -> Decimal:
    balances = account.get("balances") or {}
    current = balances.get("current")
    available = balances.get("available")
    # The UI labels this value Current balance, so use Plaid's ledger/current
    # balance. Available can be temporarily zero or reduced by pending items;
    # it is only a fallback when Plaid omits current entirely.
    return _decimal(current if current is not None else available)


def _holding_from_plaid(
    holding: dict[str, Any],
    *,
    security_lookup: dict[str, dict[str, Any]],
    as_of: datetime,
) -> SyncedHolding:
    quantity = _decimal(holding.get("quantity"))
    security = security_lookup.get(holding.get("security_id", "")) or {}
    institution_price = _decimal_or_none(holding.get("institution_price"))
    close_price = _decimal_or_none(security.get("close_price"))
    price = _value_price_from_plaid(
        holding,
        security,
        institution_price=institution_price,
        close_price=close_price,
    )
    if price is None:
        price = institution_price or close_price or Decimal("0")
    daily_gain = None
    daily_gain_percent = None
    if close_price is not None:
        daily_gain = (price - close_price) * quantity
        daily_gain_percent = (
            ((price - close_price) / close_price) * Decimal("100")
            if close_price
            else Decimal("0")
        )
    return SyncedHolding(
        provider_account_id=holding["account_id"],
        provider_security_id=holding["security_id"],
        quantity=quantity,
        cost_basis=_decimal(holding.get("cost_basis")),
        market_value=(price * quantity if price else _decimal(holding.get("institution_value"))),
        price=price,
        # One sync is one portfolio snapshot. Plaid can timestamp individual
        # holdings slightly differently, so use the shared sync timestamp to
        # keep every position in the same snapshot.
        as_of=as_of,
        daily_gain_loss=daily_gain,
        daily_gain_loss_percent=daily_gain_percent,
    )


def _value_price_from_plaid(
    holding: dict[str, Any],
    security: dict[str, Any],
    *,
    institution_price: Decimal | None,
    close_price: Decimal | None,
) -> Decimal | None:
    """Choose the Value-tab price from Plaid's settled and current fields."""
    price_date = _plaid_price_date(holding)
    close_date = _plaid_close_price_date(security)
    if institution_price is not None and price_date is not None and (
        price_date >= eastern_date()
        or (close_date is not None and price_date >= close_date)
    ):
        return institution_price
    if _is_fluctuating_security(security) and institution_price is not None and price_date is None:
        return institution_price
    return close_price or institution_price


def _is_fluctuating_security(security: dict[str, Any]) -> bool:
    security_type = str(security.get("type") or "").strip().lower().replace("-", " ")
    return any(
        marker in security_type
        for marker in ("stock", "equity", "etf", "exchange traded", "option", "crypto")
    )


def _plaid_price_date(holding: dict[str, Any]) -> date | None:
    for field in ("institution_price_datetime", "institution_price_as_of"):
        value = holding.get(field)
        if not value:
            continue
        try:
            if field.endswith("as_of"):
                return date.fromisoformat(str(value)[:10])
            parsed = _parse_datetime(value)
            return parsed.date() if parsed else None
        except (TypeError, ValueError):
            continue
    return None


def _plaid_close_price_date(security: dict[str, Any]) -> date | None:
    for field in ("close_price_datetime", "close_price_as_of"):
        value = security.get(field)
        if not value:
            continue
        try:
            if field.endswith("as_of"):
                return date.fromisoformat(str(value)[:10])
            parsed = _parse_datetime(value)
            return parsed.date() if parsed else None
        except (TypeError, ValueError):
            continue
    return None


def _first_category(transaction: dict[str, Any]) -> str:
    categories = transaction.get("category")
    return str(categories[0]) if isinstance(categories, list) and categories else "transaction"


def _decimal_or_none(value: Any) -> Decimal | None:
    if value is None:
        return None
    return Decimal(str(value))


def _json_safe(value: Any) -> Any:
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def _parse_date(value: Any) -> date | None:
    if not value:
        return None
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    return date.fromisoformat(str(value)[:10])


def _parse_datetime(value: Any) -> datetime | None:
    if not value:
        return None
    if isinstance(value, datetime):
        return value
    text = str(value).replace("Z", "+00:00")
    if len(text) == 10:
        return datetime.fromisoformat(text).replace(tzinfo=UTC)
    parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed
