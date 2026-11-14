from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from decimal import Decimal

import httpx
import pytest

from app.infrastructure.fidelity.plaid_provider import (
    PlaidFidelityAccessProvider,
    PlaidProviderError,
)
from app.interfaces.api.routes.portfolio import _is_credit_card_payment_stream


def test_checking_history_reads_all_pages(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(plaid_products={"transactions"}))
    cursors = []

    def fake_post(path, payload):
        assert path == "/transactions/sync"
        cursors.append(payload["cursor"])
        if payload["cursor"] == "":
            return {
                "added": [{"transaction_id": "first"}],
                "modified": [],
                "removed": [],
                "has_more": True,
                "next_cursor": "cursor-1",
            }
        return {
            "added": [{"transaction_id": "older"}],
            "modified": [],
            "removed": [],
            "has_more": False,
            "next_cursor": "cursor-2",
        }

    monkeypatch.setattr(provider, "_post", fake_post)

    result = provider._sync_checking_transactions({"access_token": "token"})

    assert [item["transaction_id"] for item in result["added"]] == [
        "first",
        "older",
    ]
    assert cursors == ["", "cursor-1"]
    assert result["next_cursor"] == "cursor-2"


def test_checking_history_returns_removed_transaction_ids(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(plaid_products={"transactions"}))

    monkeypatch.setattr(provider, "_post", lambda path, payload: {
        "added": [],
        "modified": [],
        "removed": [{"transaction_id": "removed-transaction"}],
        "has_more": False,
        "next_cursor": "cursor-2",
    })

    result = provider._sync_checking_transactions({"access_token": "token"}, "cursor-1")

    assert result["next_cursor"] == "cursor-2"
    assert result["removed_transaction_ids"] == ["removed-transaction"]


def test_link_token_requests_maximum_transaction_history(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_products=["transactions"],
        plaid_country_codes=["US"],
        app_name="Emerald",
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
    ))

    captured = {}

    def fake_post(path, payload):
        captured.update(payload)
        return {"link_token": "link", "expiration": "2026-11-05T00:00:00Z"}

    monkeypatch.setattr(provider, "_post", fake_post)
    provider.create_link_token("user")

    assert captured["transactions"]["days_requested"] == 730


def test_investment_history_requests_async_backfill_when_additional_consented(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
    ))
    captured: list[dict] = []

    def fake_post(path, payload):
        captured.append({"path": path, "payload": payload})
        return {
            "investment_transactions": [],
            "securities": [],
            "total_investment_transactions": 0,
        }

    monkeypatch.setattr(provider, "_post", fake_post)
    provider._sync_investment_transactions({"access_token": "token"})

    assert captured[0]["path"] == "/investments/transactions/get"
    assert captured[0]["payload"]["options"]["async_update"] is True


def test_recurring_outflows_are_scoped_to_the_requested_account(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
    ))
    captured = {}

    def fake_post(path, payload):
        captured["path"] = path
        captured["payload"] = payload
        return {"outflow_streams": [{"stream_id": "rent-stream"}], "inflow_streams": []}

    monkeypatch.setattr(provider, "_post", fake_post)
    streams = provider.get_recurring_outflow_streams("token", ["checking-account"])

    assert streams == [{"stream_id": "rent-stream"}]
    assert captured["path"] == "/transactions/recurring/get"
    assert captured["payload"]["account_ids"] == ["checking-account"]


def test_credit_card_payment_stream_is_not_an_expense() -> None:
    assert _is_credit_card_payment_stream({
        "description": "AUTOMATIC PAYMENT - THANK YOU",
        "personal_finance_category": {"detailed": "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"},
    })
    assert not _is_credit_card_payment_stream({
        "description": "Apartment rent",
        "personal_finance_category": {"detailed": "RENT_AND_UTILITIES_RENT"},
    })


def test_link_token_uses_consented_investment_and_liability_products(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_products=["transactions"],
        plaid_additional_consented_products=["investments", "liabilities"],
        plaid_country_codes=["US"],
        app_name="Emerald",
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
    ))
    captured = {}

    def fake_post(path, payload):
        captured.update(payload)
        return {"link_token": "link", "expiration": None}

    monkeypatch.setattr(provider, "_post", fake_post)
    provider.create_link_token("user")

    assert captured["products"] == ["transactions"]
    assert captured["additional_consented_products"] == ["investments", "liabilities"]
    assert "required_if_supported_products" not in captured
    assert "link_customization_name" not in captured


def test_link_token_omits_default_link_customization(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_products=["transactions"],
        plaid_additional_consented_products=[],
        plaid_country_codes=["US"],
        app_name="Emerald",
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
        plaid_link_customization_name="default",
    ))
    captured = {}

    def fake_post(path, payload):
        captured.update(payload)
        return {"link_token": "link", "expiration": None}

    monkeypatch.setattr(provider, "_post", fake_post)
    provider.create_link_token("user")

    assert "link_customization_name" not in captured


def test_update_link_token_requests_additional_consent_without_new_products(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_products=["transactions"],
        plaid_additional_consented_products=["investments", "liabilities"],
        plaid_country_codes=["US"],
        app_name="Emerald",
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
    ))
    captured = {}

    def fake_post(path, payload):
        captured.update(payload)
        return {"link_token": "link", "expiration": None}

    monkeypatch.setattr(provider, "_post", fake_post)
    provider.create_link_token("user", access_token="existing-access-token")

    assert captured["access_token"] == "existing-access-token"
    assert captured["products"] == []
    assert captured["additional_consented_products"] == ["investments", "liabilities"]
    assert "link_customization_name" not in captured
    assert "transactions" not in captured


def test_update_link_token_rechecks_investments_after_product_promotion(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_products=["transactions", "investments"],
        plaid_additional_consented_products=["investments", "liabilities"],
        plaid_country_codes=["US"],
        app_name="Emerald",
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
    ))
    captured = {}

    def fake_post(path, payload):
        captured.update(payload)
        return {"link_token": "link", "expiration": None}

    monkeypatch.setattr(provider, "_post", fake_post)
    provider.create_link_token("user", access_token="existing-access-token")

    assert captured["products"] == []
    assert captured["additional_consented_products"] == ["investments", "liabilities"]


def test_investment_fetch_surfaces_login_required_for_link_update(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
        resolved_plaid_client_id="client",
        resolved_plaid_secret="secret",
        plaid_webhook_url="https://example.test/webhook",
        plaid_products=[],
        plaid_additional_consented_products=[],
        plaid_country_codes=["US"],
    ))

    def fake_post(path, _payload):
        if path == "/item/webhook/update":
            return {}
        if path == "/accounts/get":
            return {"accounts": [{"account_id": "brokerage", "type": "investment"}]}
        if path == "/item/get":
            return {"item": {}}
        if path == "/investments/holdings/get":
            raise PlaidProviderError("ITEM_LOGIN_REQUIRED", "Update your bank login.")
        raise AssertionError(f"Unexpected Plaid endpoint: {path}")

    monkeypatch.setattr(provider, "_post", fake_post)

    result = provider.sync_investments("existing-access-token")

    assert result.holdings == []
    assert result.consent_required_error == "ITEM_LOGIN_REQUIRED"
    assert result.consent_required_account_masks == ()


def test_liability_details_are_grouped_by_account(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_additional_consented_products=["liabilities"],
    ))

    monkeypatch.setattr(provider, "_post", lambda path, payload: {
        "liabilities": {
            "credit": [{"account_id": "card-1", "minimum_payment_amount": 25.5}],
            "mortgage": [{"account_id": "mortgage-1", "next_payment_due_date": "2026-12-01"}],
        }
    })

    result = provider._sync_liabilities(
        {"access_token": "token"},
        [{"account_id": "card-1", "type": "credit"}, {"account_id": "mortgage-1", "type": "loan"}],
    )

    assert result["card-1"]["kind"] == "credit"
    assert result["card-1"]["details"]["minimum_payment_amount"] == 25.5
    assert result["mortgage-1"]["kind"] == "mortgage"


def test_hybrid_checking_and_investment_syncs_checking_when_investment_requires_consent(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
        resolved_plaid_client_id="client",
        resolved_plaid_secret="secret",
        plaid_webhook_url="",
        plaid_products=["transactions"],
        plaid_additional_consented_products=["investments"],
        plaid_country_codes=["US"],
    ))

    def fake_post(path, _payload):
        if path == "/accounts/get":
            return {
                "accounts": [
                    {"account_id": "chk", "type": "depository", "subtype": "checking", "name": "Checking", "mask": "7580"},
                    {"account_id": "inv", "type": "investment", "name": "Brokerage", "mask": "7067"},
                ]
            }
        if path == "/item/get":
            return {"item": {}}
        if path == "/investments/holdings/get":
            raise PlaidProviderError("ADDITIONAL_CONSENT_REQUIRED", "Investments consent required")
        if path == "/transactions/sync":
            return {
                "added": [
                    {
                        "transaction_id": "tx-1",
                        "account_id": "chk",
                        "amount": 25.0,
                        "date": "2026-11-01",
                        "name": "Grocery Store",
                        "personal_finance_category": {"primary": "FOOD_AND_DRINK"},
                    }
                ],
                "modified": [],
                "removed": [],
                "has_more": False,
                "next_cursor": "cursor-after-sync",
            }
        raise AssertionError(f"Unexpected endpoint: {path}")

    monkeypatch.setattr(provider, "_post", fake_post)
    result = provider.sync_investments("existing-access-token")

    assert len(result.accounts) == 2
    assert len(result.transactions) == 1
    assert result.transactions[0].provider_transaction_id == "tx-1"
    assert result.consent_required_error == "ADDITIONAL_CONSENT_REQUIRED"
    assert result.consent_required_account_masks == ("7580", "7067")


def test_missing_investment_product_is_reported_before_empty_activity(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
        resolved_plaid_client_id="client",
        resolved_plaid_secret="secret",
        plaid_webhook_url="",
        plaid_products=["transactions", "investments"],
        plaid_additional_consented_products=["investments"],
        plaid_country_codes=["US"],
    ))

    def fake_post(path, _payload):
        if path == "/accounts/get":
            return {"accounts": [{"account_id": "inv", "type": "investment", "mask": "7067"}]}
        if path == "/item/get":
            return {"item": {}}
        if path == "/investments/holdings/get":
            raise PlaidProviderError("ADDITIONAL_CONSENT_REQUIRED", "Investments consent required")
        if path == "/transactions/sync":
            return {"added": [], "modified": [], "removed": [], "has_more": False, "next_cursor": "cursor"}
        raise AssertionError(f"Unexpected endpoint: {path}")

    monkeypatch.setattr(provider, "_post", fake_post)
    result = provider.sync_investments("existing-access-token")

    assert result.holdings == []
    assert result.transactions == []
    assert result.consent_required_error == "ADDITIONAL_CONSENT_REQUIRED"
    assert result.consent_required_account_masks == ("7067",)


def test_investment_only_consent_error_keeps_item_linked_and_returns_update_action(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
        resolved_plaid_client_id="client",
        resolved_plaid_secret="secret",
        plaid_webhook_url="",
        plaid_products=["investments"],
        plaid_additional_consented_products=[],
        plaid_country_codes=["US"],
    ))

    def fake_post(path, _payload):
        if path == "/accounts/get":
            return {"accounts": [{"account_id": "inv", "type": "investment", "mask": "7067"}]}
        if path == "/item/get":
            return {"item": {}}
        if path == "/investments/holdings/get":
            raise PlaidProviderError("ADDITIONAL_CONSENT_REQUIRED", "Investments consent required")
        if path == "/transactions/sync":
            raise AssertionError("investment-only item must not call checking sync")
        raise AssertionError(f"Unexpected endpoint: {path}")

    monkeypatch.setattr(provider, "_post", fake_post)
    result = provider.sync_investments("existing-access-token")

    assert result.accounts[0].provider_account_id == "inv"
    assert result.holdings == []
    assert result.consent_required_error == "ADDITIONAL_CONSENT_REQUIRED"
    assert result.consent_required_account_masks == ("7067",)


def test_investment_holdings_are_retained_when_activity_request_times_out(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
        resolved_plaid_client_id="client",
        resolved_plaid_secret="secret",
        plaid_webhook_url="",
        plaid_products=["investments"],
        plaid_additional_consented_products=[],
        plaid_country_codes=["US"],
    ))

    def fake_post(path, _payload):
        if path == "/accounts/get":
            return {"accounts": [{"account_id": "inv", "type": "investment", "mask": "7067"}]}
        if path == "/item/get":
            return {"item": {}}
        if path == "/investments/holdings/get":
            return {
                "holdings": [{
                    "account_id": "inv",
                    "security_id": "sec-1",
                    "quantity": 2,
                    "institution_value": 100,
                    "institution_price": 50,
                }],
                "securities": [{"security_id": "sec-1", "ticker_symbol": "ABC", "name": "ABC Inc."}],
            }
        if path == "/investments/transactions/get":
            raise httpx.ReadTimeout("Plaid investment activity timed out")
        raise AssertionError(f"Unexpected endpoint: {path}")

    monkeypatch.setattr(provider, "_post", fake_post)
    result = provider.sync_investments("existing-access-token")

    assert len(result.holdings) == 1
    assert result.holdings[0].provider_security_id == "sec-1"
    assert result.transactions == []
    assert "investment transactions" in (result.transactions_sync_warning or "")


def test_normalize_persists_fidelity_sweep_cash_when_plaid_returns_it_as_available_balance() -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace())
    result = provider._normalize(
        {
            "accounts": [{
                "account_id": "inv",
                "type": "investment",
                "mask": "7067",
                "balances": {"available": 500, "current": 1500, "iso_currency_code": "USD"},
            }],
            "holdings": [{
                "account_id": "inv",
                "security_id": "sec-1",
                "quantity": 2,
                "institution_value": 1000,
                "institution_price": 500,
            }],
            "securities": [{
                "security_id": "sec-1",
                "ticker_symbol": "ABC",
                "name": "ABC Inc.",
                "type": "common stock",
                "close_price": 400,
            }],
        },
        {
            "investment_transactions": [],
            "securities": [{
                "security_id": "sec-spaxx",
                "ticker_symbol": "SPAXX",
                "name": "Fidelity Government Money Market",
                "type": "mutual fund",
                "is_cash_equivalent": True,
            }],
        },
        {"added": []},
        "Fidelity",
        {},
    )

    assert len(result.holdings) == 2
    assert len({holding.as_of for holding in result.holdings}) == 1
    sweep = next(holding for holding in result.holdings if holding.provider_security_id == "sec-spaxx")
    assert sweep.market_value == Decimal("500")
    abc = next(holding for holding in result.holdings if holding.provider_security_id == "sec-1")
    assert abc.daily_gain_loss == Decimal("200")
    assert abc.daily_gain_loss_percent == Decimal("25")
    assert any(security.symbol == "SPAXX" for security in result.securities)


def test_plaid_current_balance_uses_current_ledger_balance() -> None:
    from app.infrastructure.fidelity.plaid_provider import _pending_adjusted_balance

    assert _pending_adjusted_balance({
        "type": "depository",
        "subtype": "checking",
        "balances": {"available": 0, "current": 7977.30},
    }) == Decimal("7977.3")


def test_investment_transactions_send_pagination_options_in_plaid_shape(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
        resolved_plaid_client_id="client",
        resolved_plaid_secret="secret",
        plaid_webhook_url="",
        plaid_products=["investments"],
        plaid_additional_consented_products=[],
        plaid_country_codes=["US"],
    ))
    calls = []

    def fake_post(path, payload):
        calls.append((path, payload))
        return {
            "investment_transactions": [],
            "total_investment_transactions": 0,
        }

    monkeypatch.setattr(provider, "_post", fake_post)
    result = provider._sync_investment_transactions({"access_token": "token"})

    assert result == {"investment_transactions": [], "securities": []}
    path, payload = calls[0]
    assert path == "/investments/transactions/get"
    assert payload["options"] == {"count": 500, "offset": 0, "async_update": True}
    assert "count" not in payload
    assert "offset" not in payload


def test_full_history_investment_fetch_disables_async_update(monkeypatch) -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace(
        plaid_configured=True,
        resolved_plaid_credentials=("client", "secret"),
        resolved_plaid_client_id="client",
        resolved_plaid_secret="secret",
        plaid_webhook_url="",
        plaid_products=["transactions"],
        plaid_additional_consented_products=["investments"],
        plaid_country_codes=["US"],
    ))
    calls = []

    def fake_post(path, payload):
        calls.append((path, payload))
        return {"investment_transactions": [], "total_investment_transactions": 0}

    monkeypatch.setattr(provider, "_post", fake_post)
    provider._sync_investment_transactions({"access_token": "token"}, full_history=True)

    assert calls[0][1]["options"]["async_update"] is False


def test_plaid_value_uses_settled_close_for_daily_nav_holdings() -> None:
    provider = PlaidFidelityAccessProvider(SimpleNamespace())
    result = provider._normalize(
        {
            "accounts": [{"account_id": "inv", "type": "investment", "balances": {"iso_currency_code": "USD"}}],
            "holdings": [{
                "account_id": "inv",
                "security_id": "fund-1",
                "quantity": 10,
                "institution_value": 1230,
                "institution_price": 123,
                "institution_price_as_of": datetime.now(UTC).date().isoformat(),
            }],
            "securities": [{
                "security_id": "fund-1",
                "ticker_symbol": "FUND",
                "name": "Daily NAV Fund",
                "type": "mutual fund",
                "close_price": 120,
            }],
        },
        {"investment_transactions": []},
        {"added": []},
        "Fidelity",
        {},
    )

    holding = result.holdings[0]
    assert holding.price == Decimal("123")
    assert holding.market_value == Decimal("1230")
    assert holding.daily_gain_loss == Decimal("30")


def test_link_customization_error_is_logged_and_explained_without_credentials(monkeypatch, caplog) -> None:
    import logging

    from app.infrastructure.fidelity import plaid_provider as module

    plaid_body = {
        "error_type": "INVALID_INPUT",
        "error_code": "INVALID_LINK_CUSTOMIZATION",
        "error_message": "At least one Data Transparency Messaging use case is required to be configured.",
        "display_message": None,
        "request_id": "req-123",
    }
    real_client = httpx.Client

    def mock_client(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(lambda request: httpx.Response(400, json=plaid_body))
        return real_client(*args, **kwargs)

    monkeypatch.setattr(module.httpx, "Client", mock_client)
    provider = PlaidFidelityAccessProvider(SimpleNamespace(plaid_base_url="https://production.plaid.com"))

    with caplog.at_level(logging.WARNING, logger="emerald.plaid"):
        with pytest.raises(PlaidProviderError) as raised:
            provider._post("/link/token/create", {"client_id": "id-value", "secret": "secret-value"})

    assert raised.value.error_code == "INVALID_LINK_CUSTOMIZATION"
    assert "temporarily unavailable" in raised.value.display_message
    assert "retry" not in raised.value.display_message.lower()
    assert "Data Transparency Messaging" in caplog.text
    assert "req-123" in caplog.text
    assert "secret-value" not in caplog.text and "id-value" not in caplog.text


def test_credit_card_subtype_with_a_space_is_a_card_not_an_investment_cash_position() -> None:
    from app.domain.accounts.entities import is_investment_account

    provider = PlaidFidelityAccessProvider(SimpleNamespace())
    result = provider._normalize(
        {
            "accounts": [{
                "account_id": "card",
                "type": "credit",
                "subtype": "credit card",
                "mask": "7442",
                # Available credit, not money the user holds.
                "balances": {"available": 2745.68, "current": 0, "iso_currency_code": "USD"},
            }],
            "holdings": [],
            "securities": [],
        },
        {"investment_transactions": []},
        {"added": []},
        "Chase",
        {},
    )

    assert result.accounts[0].account_type == "credit_card"
    assert not is_investment_account(result.accounts[0].account_type)
    assert result.holdings == []
