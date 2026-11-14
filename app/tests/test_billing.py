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


class FakeStripeClient:
    def __init__(self, checkout):
        self.v1 = SimpleNamespace(checkout=SimpleNamespace(sessions=checkout))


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
