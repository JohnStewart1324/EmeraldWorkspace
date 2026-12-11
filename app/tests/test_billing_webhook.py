"""Stripe webhooks must update the plan; signed events are replayed end to end."""

import hashlib
import hmac
import json
import time
from datetime import UTC, datetime

import pytest
import stripe
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.core.config import Settings, get_settings
from app.infrastructure.database import Base
from app.infrastructure.models import SubscriptionModel
from app.interfaces.api.routes import billing

SECRET = "whsec_test_secret"
OWNER = "oidc:buyer"
PERIOD_END = 1797000000


def signed(event: dict) -> tuple[bytes, dict]:
    payload = json.dumps(event).encode()
    timestamp = int(time.time())
    digest = hmac.new(SECRET.encode(), f"{timestamp}.".encode() + payload, hashlib.sha256).hexdigest()
    return payload, {"stripe-signature": f"t={timestamp},v1={digest}", "content-type": "application/json"}


def subscription(status="active", period_on_item=True) -> dict:
    item = {"price": {"recurring": {"interval": "month"}}}
    sub = {"id": "sub_1", "object": "subscription", "customer": "cus_1", "status": status,
           "metadata": {"plan_id": "plus", "owner_id": OWNER}, "cancel_at_period_end": False,
           "items": {"object": "list", "data": [item]}}
    # Recent Stripe API versions put current_period_end on the item, not the subscription.
    (item if period_on_item else sub)["current_period_end"] = PERIOD_END
    return sub


@pytest.fixture
def setup(monkeypatch):
    engine = create_engine("sqlite+pysqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        session.add(SubscriptionModel(owner_id=OWNER, plan_id="basic", status="inactive", stripe_customer_id="cus_1"))
        session.commit()
    monkeypatch.setattr(billing, "engine", engine)
    app = FastAPI()
    app.include_router(billing.webhook_router, prefix="/api")
    app.dependency_overrides[get_settings] = lambda: Settings(
        app_env="test", stripe_webhook_secret=SECRET, stripe_secret_key="sk_test_unused"
    )

    class FakeSubscriptions:
        def retrieve(self, _subscription_id):
            return stripe.StripeObject.construct_from(subscription(), "sk_test_unused")

    class FakeClient:
        def __init__(self, *_args, **_kwargs):
            self.v1 = type("V1", (), {"subscriptions": FakeSubscriptions()})()

    monkeypatch.setattr(billing.stripe, "StripeClient", FakeClient)

    def record():
        with Session(engine) as session:
            return session.get(SubscriptionModel, OWNER)

    return TestClient(app), record


def test_checkout_completed_upgrades_the_plan(setup):
    client, record = setup
    payload, headers = signed({
        "id": "evt_1", "type": "checkout.session.completed",
        "data": {"object": {"object": "checkout.session", "customer": "cus_1", "subscription": "sub_1",
                            "client_reference_id": OWNER, "metadata": {"plan_id": "plus", "owner_id": OWNER}}},
    })
    response = client.post("/api/billing/webhook", content=payload, headers=headers)
    assert response.status_code == 200
    saved = record()
    assert (saved.plan_id, saved.status, saved.interval) == ("plus", "active", "month")
    assert saved.current_period_end == datetime.fromtimestamp(PERIOD_END, UTC).replace(tzinfo=None) or \
        saved.current_period_end == datetime.fromtimestamp(PERIOD_END, UTC)


@pytest.mark.parametrize("period_on_item", [True, False])
def test_subscription_updates_and_cancellation_are_applied(setup, period_on_item):
    client, record = setup
    payload, headers = signed({"id": "evt_2", "type": "customer.subscription.updated",
                               "data": {"object": subscription(period_on_item=period_on_item)}})
    assert client.post("/api/billing/webhook", content=payload, headers=headers).status_code == 200
    assert (record().plan_id, record().status) == ("plus", "active")
    assert record().current_period_end is not None

    payload, headers = signed({"id": "evt_3", "type": "customer.subscription.deleted",
                               "data": {"object": subscription(status="canceled")}})
    assert client.post("/api/billing/webhook", content=payload, headers=headers).status_code == 200
    assert record().status == "canceled"


def test_unsigned_or_tampered_events_are_rejected(setup):
    client, record = setup
    payload, headers = signed({"id": "evt_4", "type": "customer.subscription.updated",
                               "data": {"object": subscription()}})
    tampered = payload.replace(b'"active"', b'"trialing"')
    assert client.post("/api/billing/webhook", content=tampered, headers=headers).status_code == 400
    assert client.post("/api/billing/webhook", content=payload, headers={"content-type": "application/json"}).status_code == 400
    assert record().plan_id == "basic"


def test_a_trial_gives_paid_access_until_it_converts_or_is_cancelled(setup):
    from app.core.plan_limits import effective_plan

    client, record = setup
    payload, headers = signed({"id": "evt_5", "type": "customer.subscription.created",
                               "data": {"object": subscription(status="trialing")}})
    assert client.post("/api/billing/webhook", content=payload, headers=headers).status_code == 200
    assert (record().status, effective_plan(record())) == ("trialing", "plus")
    # The trial ends and the first payment goes through.
    payload, headers = signed({"id": "evt_6", "type": "customer.subscription.updated",
                               "data": {"object": subscription(status="active")}})
    assert client.post("/api/billing/webhook", content=payload, headers=headers).status_code == 200
    assert (record().status, effective_plan(record())) == ("active", "plus")


def test_a_trial_cancelled_before_it_ends_falls_back_to_basic(setup):
    from app.core.plan_limits import effective_plan

    client, record = setup
    payload, headers = signed({"id": "evt_7", "type": "customer.subscription.deleted",
                               "data": {"object": subscription(status="canceled")}})
    assert client.post("/api/billing/webhook", content=payload, headers=headers).status_code == 200
    assert effective_plan(record()) == "basic"
