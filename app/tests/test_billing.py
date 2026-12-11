from types import SimpleNamespace

import stripe
from fastapi import HTTPException

from app.core.authentication import CurrentUser
from app.core.config import Settings
from app.infrastructure.models import SubscriptionModel
from app.interfaces.api.routes import billing


class FakeSession:
    def __init__(self, record: SubscriptionModel):
        self.record = record

    def get(self, model, owner_id):
        return self.record if owner_id == self.record.owner_id else None


class FakeCheckoutSessions:
    def __init__(self, error: Exception | None = None):
        self.payload = None
        self.error = error

    def create(self, payload):
        self.payload = payload
        if self.error:
            raise self.error
        return SimpleNamespace(url="https://checkout.stripe.com/c/pay/test")


class FakeSubscriptions:
    def __init__(self, existing: list | None = None):
        self.existing = existing or []
        self.queries: list[dict] = []

    def list(self, params):
        self.queries.append(params)
        return SimpleNamespace(data=self.existing)


class FakeStripeClient:
    def __init__(self, checkout, subscriptions: FakeSubscriptions | None = None):
        self.v1 = SimpleNamespace(
            checkout=SimpleNamespace(sessions=checkout),
            subscriptions=subscriptions or FakeSubscriptions(),
        )


def _settings() -> Settings:
    return Settings(
        app_env="test",
        auth_mode="local",
        stripe_secret_key="sk_test_placeholder",
        stripe_price_plus_monthly="price_plus_monthly",
        stripe_billing_return_url="https://www.emeraldworkspace.com/",
    )


def _record() -> SubscriptionModel:
    record = SubscriptionModel(owner_id="oidc:test", stripe_customer_id="cus_test")
    return record


def test_checkout_disables_managed_payments_until_products_have_tax_codes(monkeypatch):
    checkout = FakeCheckoutSessions()
    monkeypatch.setattr(billing, "_stripe_client", lambda settings: FakeStripeClient(checkout))

    result = billing.create_checkout_session(
        billing.CheckoutRequest(plan_id="plus", interval="month"),
        session=FakeSession(_record()),
        user=CurrentUser(owner_id="oidc:test", email="owner@example.com"),
        settings=_settings(),
    )

    assert result["url"].startswith("https://checkout.stripe.com/")
    assert checkout.payload["managed_payments"] == {"enabled": False}
    assert checkout.payload["line_items"] == [{"price": "price_plus_monthly", "quantity": 1}]


def test_checkout_maps_stripe_failure_to_gateway_error(monkeypatch):
    checkout = FakeCheckoutSessions(error=stripe.error.StripeError("Stripe rejected checkout"))
    monkeypatch.setattr(billing, "_stripe_client", lambda settings: FakeStripeClient(checkout))

    try:
        billing.create_checkout_session(
            billing.CheckoutRequest(plan_id="plus", interval="month"),
            session=FakeSession(_record()),
            user=CurrentUser(owner_id="oidc:test", email="owner@example.com"),
            settings=_settings(),
        )
    except HTTPException as exc:
        assert exc.status_code == 502
        assert "Stripe could not start checkout" in exc.detail
    else:
        raise AssertionError("Stripe errors must be translated to a gateway error")


def _checkout(monkeypatch, record: SubscriptionModel, subscriptions: FakeSubscriptions | None = None):
    checkout = FakeCheckoutSessions()
    monkeypatch.setattr(billing, "_stripe_client", lambda settings: FakeStripeClient(checkout, subscriptions))
    result = billing.create_checkout_session(
        billing.CheckoutRequest(plan_id="plus", interval="month"),
        session=FakeSession(record),
        user=CurrentUser(owner_id="oidc:test", email="owner@example.com"),
        settings=_settings(),
    )
    return result, checkout.payload


def test_first_subscription_starts_a_14_day_trial_with_a_card_required(monkeypatch):
    subscriptions = FakeSubscriptions()
    result, payload = _checkout(monkeypatch, _record(), subscriptions)

    assert result["trial"] is True
    assert payload["payment_method_collection"] == "always"
    assert payload["subscription_data"]["trial_period_days"] == 14
    assert payload["subscription_data"]["trial_settings"] == {"end_behavior": {"missing_payment_method": "cancel"}}
    assert payload["subscription_data"]["metadata"]["plan_id"] == "plus"
    assert subscriptions.queries == [{"customer": "cus_test", "status": "all", "limit": 1}]


def test_no_second_trial_when_stripe_has_an_earlier_subscription(monkeypatch):
    earlier = SimpleNamespace(id="sub_old", status="canceled")
    result, payload = _checkout(monkeypatch, _record(), FakeSubscriptions([earlier]))

    assert result["trial"] is False
    assert "trial_period_days" not in payload["subscription_data"]
    assert payload["payment_method_collection"] == "always"


def test_no_trial_when_the_account_already_had_a_subscription(monkeypatch):
    record = _record()
    record.stripe_subscription_id = "sub_old"
    record.plan_id = "plus"
    record.status = "canceled"
    subscriptions = FakeSubscriptions()
    result, payload = _checkout(monkeypatch, record, subscriptions)

    assert result["trial"] is False
    assert "trial_period_days" not in payload["subscription_data"]
    assert subscriptions.queries == []


def test_trial_eligibility_rules():
    assert billing.trial_eligible(None) is True
    assert billing.trial_eligible(SubscriptionModel(owner_id="a", plan_id="basic", status="inactive")) is True
    assert billing.trial_eligible(SubscriptionModel(owner_id="a", plan_id="plus", status="active")) is False
    assert billing.trial_eligible(
        SubscriptionModel(owner_id="a", plan_id="plus", status="canceled", stripe_subscription_id="sub_1")
    ) is False


def test_billing_portal_uses_the_active_portal_configuration():
    created = {}

    class Configurations:
        def list(self, params):
            assert params == {"active": True, "limit": 10}
            return SimpleNamespace(data=[SimpleNamespace(id="bpc_api", is_default=False)])

    class PortalSessions:
        def create(self, params):
            created.update(params)
            return SimpleNamespace(url="https://billing.stripe.com/p/session/test")

    client = SimpleNamespace(v1=SimpleNamespace(billing_portal=SimpleNamespace(
        configurations=Configurations(), sessions=PortalSessions())))
    record = _record()
    record.stripe_subscription_id = "sub_1"
    original = billing._stripe_client
    billing._stripe_client = lambda settings: client
    try:
        result = billing.create_portal_session(
            session=FakeSession(record),
            user=CurrentUser(owner_id="oidc:test", email="owner@example.com"),
            settings=_settings(),
        )
    finally:
        billing._stripe_client = original
    assert result["url"].startswith("https://billing.stripe.com/")
    assert created == {"customer": "cus_test", "return_url": "https://www.emeraldworkspace.com/", "configuration": "bpc_api"}
