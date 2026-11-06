from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import httpx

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
from app.core.config import Settings


class PlaidFidelityAccessProvider:
    """Adapter for Fidelity Access through Plaid Investments."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def create_link_token(self, client_user_id: str) -> LinkToken:
        self._ensure_configured()
        client_id, secret = self._settings.resolved_plaid_credentials
        payload = {
            "client_id": client_id,
            "secret": secret,
            "client_name": self._settings.app_name,
            "country_codes": self._settings.plaid_country_codes,
            "language": "en",
            "user": {"client_user_id": client_user_id},
            "products": self._settings.plaid_products,
        }
        if "transactions" in self._settings.plaid_products:
            # Request Plaid's maximum initial transaction history window. This
            # must be nested under the Transactions product configuration.
            payload["transactions"] = {"days_requested": 730}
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

    def sync_investments(self, access_token: str) -> InvestmentSyncResult:
        self._ensure_configured()
        client_id, secret = self._settings.resolved_plaid_credentials
        credentials = {
            "client_id": client_id,
            "secret": secret,
            "access_token": access_token,
        }
        accounts_data = self._post("/accounts/get", credentials)
        institution_name = self._institution_name(access_token)

        # An Item can contain checking accounts, investment accounts, or both.
        # Fetch investment data only when the Item exposes an investment account;
        # checking-only Items must still sync successfully.
        account_rows = accounts_data.get("accounts", [])
        has_investments = any(
            str(account.get("type") or "").lower() in {"investment", "brokerage"}
            for account in account_rows
        )
        holdings_data: dict[str, Any] = {"accounts": account_rows, "holdings": [], "securities": []}
        investment_transactions: dict[str, Any] = {"investment_transactions": []}
        if has_investments:
            try:
                holdings_data = self._post("/investments/holdings/get", credentials)
                holdings_data["accounts"] = account_rows
                investment_transactions = self._sync_investment_transactions(credentials)
            except httpx.HTTPStatusError:
                # Keep the accounts visible when an institution does not expose
                # investment data even though accounts/get succeeded.
                holdings_data = {"accounts": account_rows, "holdings": [], "securities": []}

        checking_transactions = self._sync_checking_transactions(credentials)
        return self._normalize(
            holdings_data,
            investment_transactions,
            checking_transactions,
            institution_name,
        )

    def _sync_checking_transactions(
        self, credentials: dict[str, str]
    ) -> dict[str, Any]:
        if "transactions" not in self._settings.plaid_products:
            return {"added": []}

        start_date = (date.today() - timedelta(days=730)).isoformat()
        end_date = date.today().isoformat()
        transactions: list[dict[str, Any]] = []
        try:
            while True:
                response = self._post(
                    "/transactions/get",
                    {
                        **credentials,
                        "start_date": start_date,
                        "end_date": end_date,
                        "options": {"count": 500, "offset": len(transactions)},
                    },
                )
                page = response.get("transactions", [])
                transactions.extend(page)
                total = int(response.get("total_transactions") or len(transactions))
                if not page or len(transactions) >= total:
                    break
        except httpx.HTTPStatusError:
            # Fall back to incremental sync for Items that cannot serve the
            # historical get endpoint yet, while preserving existing behavior.
            cursor = ""
            try:
                while True:
                    response = self._post(
                        "/transactions/sync",
                        {**credentials, "cursor": cursor},
                    )
                    transactions.extend(response.get("added", []))
                    transactions.extend(response.get("modified", []))
                    if not response.get("has_more"):
                        break
                    next_cursor = response.get("next_cursor") or ""
                    if not next_cursor or next_cursor == cursor:
                        break
                    cursor = next_cursor
            except httpx.HTTPStatusError:
                return {"added": []}
        return {"added": transactions}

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
        except (httpx.HTTPError, KeyError, TypeError):
            pass
        return "Linked institution"

    def _post(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        with httpx.Client(base_url=self._settings.plaid_base_url, timeout=30) as client:
            response = client.post(path, json=payload)
            response.raise_for_status()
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
            )
            for account in holdings_data.get("accounts", [])
        ]

        security_lookup = {
            security["security_id"]: security
            for security in holdings_data.get("securities", [])
            if security.get("security_id")
        }
        securities = [self._security_from_plaid(security) for security in security_lookup.values()]
        synced_at = datetime.now(UTC)

        holdings = [
            SyncedHolding(
                provider_account_id=holding["account_id"],
                provider_security_id=holding["security_id"],
                quantity=_decimal(holding.get("quantity")),
                cost_basis=_decimal(holding.get("cost_basis")),
                market_value=_decimal(holding.get("institution_value")),
                price=_decimal(holding.get("institution_price")),
                as_of=_parse_datetime(holding.get("institution_price_as_of")) or synced_at,
            )
            for holding in holdings_data.get("holdings", [])
            if holding.get("account_id") and holding.get("security_id")
        ]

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
        )

    def _sync_investment_transactions(self, credentials: dict[str, str]) -> dict[str, Any]:
        """Fetch the complete Plaid investment transaction window.

        Plaid paginates this endpoint.  The old implementation accepted the
        default first page, which made reconstructed history silently omit
        older trades whenever an account had more than the default page size.
        """
        start_date = (date.today() - timedelta(days=730)).isoformat()
        end_date = date.today().isoformat()
        all_transactions: list[dict[str, Any]] = []
        offset = 0
        page_size = 500
        while True:
            response = self._post(
                "/investments/transactions/get",
                {
                    **credentials,
                    "start_date": start_date,
                    "end_date": end_date,
                    "count": page_size,
                    "offset": offset,
                },
            )
            page = response.get("investment_transactions", [])
            all_transactions.extend(page)
            total = int(response.get("total_investment_transactions") or len(all_transactions))
            if not page or len(all_transactions) >= total:
                break
            offset += len(page)
        return {"investment_transactions": all_transactions}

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
            transaction_type=transaction.get("type") or transaction.get("subtype") or "unknown",
            category=None,
            trade_date=_parse_date(transaction.get("date")) or date.today(),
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
            trade_date=_parse_date(transaction.get("date")) or date.today(),
            settle_date=_parse_date(transaction.get("authorized_date")),
            quantity=None,
            price=None,
            amount=-amount,
            fees=Decimal("0"),
            description=transaction.get("merchant_name") or transaction.get("name") or "Checking transaction",
        )


def _decimal(value: Any) -> Decimal:
    if value is None:
        return Decimal("0")
    return Decimal(str(value))


def _normalize_account_type(subtype: Any, account_type: Any) -> str:
    normalized = str(subtype or account_type or "brokerage").lower().replace("-", "_")
    if normalized in {"checking", "savings", "credit", "credit_card", "money_market"}:
        return normalized
    if normalized in {"roth", "roth_ira"}:
        return "roth_ira"
    if normalized in {"ira", "traditional_ira", "sep_ira", "simple_ira"}:
        return "ira"
    return normalized


def _pending_adjusted_balance(account: dict[str, Any]) -> Decimal:
    balances = account.get("balances") or {}
    account_type = _normalize_account_type(account.get("subtype"), account.get("type"))
    available = balances.get("available")
    current = balances.get("current")
    if account_type in {"checking", "savings", "money_market"} and available is not None:
        return _decimal(available)
    return _decimal(current)


def _first_category(transaction: dict[str, Any]) -> str:
    categories = transaction.get("category")
    return str(categories[0]) if isinstance(categories, list) and categories else "transaction"


def _decimal_or_none(value: Any) -> Decimal | None:
    if value is None:
        return None
    return Decimal(str(value))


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
