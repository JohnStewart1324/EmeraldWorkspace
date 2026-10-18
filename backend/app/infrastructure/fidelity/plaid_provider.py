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
        payload = {
            "client_id": self._settings.plaid_client_id,
            "secret": self._settings.plaid_secret,
            "client_name": self._settings.app_name,
            "country_codes": self._settings.plaid_country_codes,
            "language": "en",
            "user": {"client_user_id": client_user_id},
            "products": self._settings.plaid_products,
        }
        data = self._post("/link/token/create", payload)
        expiration = _parse_datetime(data.get("expiration"))
        return LinkToken(token=data["link_token"], expiration=expiration)

    def exchange_public_token(self, public_token: str) -> AccessTokenExchange:
        self._ensure_configured()
        data = self._post(
            "/item/public_token/exchange",
            {
                "client_id": self._settings.plaid_client_id,
                "secret": self._settings.plaid_secret,
                "public_token": public_token,
            },
        )
        institution_name = "Fidelity"
        item = data.get("item")
        if isinstance(item, dict):
            institution_name = item.get("institution_name") or institution_name
        return AccessTokenExchange(
            access_token=data["access_token"],
            external_item_id=data.get("item_id"),
            institution_name=institution_name,
        )

    def sync_investments(self, access_token: str) -> InvestmentSyncResult:
        self._ensure_configured()
        holdings_data = self._post(
            "/investments/holdings/get",
            {
                "client_id": self._settings.plaid_client_id,
                "secret": self._settings.plaid_secret,
                "access_token": access_token,
            },
        )
        start_date = (date.today() - timedelta(days=730)).isoformat()
        end_date = date.today().isoformat()
        transactions_data = self._post(
            "/investments/transactions/get",
            {
                "client_id": self._settings.plaid_client_id,
                "secret": self._settings.plaid_secret,
                "access_token": access_token,
                "start_date": start_date,
                "end_date": end_date,
            },
        )
        return self._normalize(holdings_data, transactions_data)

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
    ) -> InvestmentSyncResult:
        accounts = [
            SyncedAccount(
                provider_account_id=account["account_id"],
                name=account.get("name") or account.get("official_name") or "Fidelity Account",
                mask=account.get("mask"),
                account_type=account.get("subtype") or account.get("type") or "brokerage",
                institution_name="Fidelity",
                currency=account.get("balances", {}).get("iso_currency_code") or "USD",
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

        return InvestmentSyncResult(
            accounts=accounts,
            securities=securities,
            holdings=holdings,
            transactions=transactions,
            synced_at=synced_at,
        )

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


def _decimal(value: Any) -> Decimal:
    if value is None:
        return Decimal("0")
    return Decimal(str(value))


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
