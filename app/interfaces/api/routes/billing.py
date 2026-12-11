from __future__ import annotations

import json
from datetime import UTC, datetime
from secrets import choice
from string import ascii_lowercase
from typing import Any, Literal

import stripe
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.authentication import CurrentUser, get_current_user
from app.core.config import Settings, get_settings
from app.core.plan_limits import (
    PAID_PLAN_IDS,
    effective_plan,
    has_paid_access,
    limits_for,
)
from app.infrastructure.database import engine
from app.infrastructure.models import SubscriptionModel
from app.infrastructure.plan_usage import (
    AI_ANALYSES,
    STATEMENT_IMPORTS,
    account_count,
    chat_prompt_usage,
    usage_count,
)
from app.interfaces.api.dependencies import get_db_session

router = APIRouter(prefix="/billing", tags=["billing"])
webhook_router = APIRouter(prefix="/billing", tags=["billing-webhook"])

PLAN_IDS = set(PAID_PLAN_IDS)
# New Plus and Pro subscriptions start with a free trial. A card is collected at
# checkout and charged when the trial ends, unless the subscription is canceled first.
TRIAL_DAYS = 14
PLAID_ACCOUNT_LIMITS = {plan: limits_for(plan).plaid_accounts for plan in PAID_PLAN_IDS}


class CheckoutRequest(BaseModel):
    plan_id: str
    interval: str = "month"
    # Where the upgrade started. Purchases begun in the Google Play app are
    # tagged so they can be reported to Google (external content links program).
    channel: Literal["web", "android_app"] = "web"


def _configured_price(settings: Settings, plan_id: str, interval: str) -> str:
    prices = {
        ("plus", "month"): settings.stripe_price_plus_monthly,
        ("plus", "year"): settings.stripe_price_plus_annual,
        ("pro", "month"): settings.stripe_price_pro_monthly,
        ("pro", "year"): settings.stripe_price_pro_annual,
    }
    return prices.get((plan_id, interval), "")


def _integration_identifier() -> str:
    suffix = "".join(choice(ascii_lowercase) for _ in range(8))
    return f"emerald_workspace_{suffix}"


def _stripe_client(settings: Settings) -> stripe.StripeClient:
    secret_key = settings.resolved_stripe_secret_key
    if not secret_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Stripe is not configured. Add a server-side Stripe key first.",
        )
    return stripe.StripeClient(secret_key)


def _get_or_create_subscription(session: Session, owner_id: str) -> SubscriptionModel:
    record = session.get(SubscriptionModel, owner_id)
    if record is None:
        record = SubscriptionModel(owner_id=owner_id, plan_id="basic", status="inactive")
        session.add(record)
        session.flush()
    return record


def ensure_promotional_subscription(
    session: Session, user: CurrentUser, settings: Settings
) -> SubscriptionModel | None:
    """Grant configured complimentary Pro or Plus access without creating a Stripe charge.

    Only verified emails reach ``user.email``. Pro wins if an email is on both lists.
    """
    email = (user.email or "").strip().casefold()

    def listed(emails: list[str]) -> bool:
        return email in {item.strip().casefold() for item in emails if item.strip()}

    if not email:
        return session.get(SubscriptionModel, user.owner_id)
    if listed(settings.promotional_pro_emails):
        plan_id = "pro"
    elif listed(settings.promotional_plus_emails):
        plan_id = "plus"
    else:
        return session.get(SubscriptionModel, user.owner_id)

    record = session.get(SubscriptionModel, user.owner_id)
    if record is None:
        record = SubscriptionModel(owner_id=user.owner_id)
        session.add(record)
    elif (
        record.plan_id == plan_id
        and record.status == "active"
        and record.interval is None
        and record.current_period_end is None
        and not record.cancel_at_period_end
        and record.payment_failed_at is None
    ):
        return record
    record.plan_id = plan_id
    record.status = "active"
    record.interval = None
    record.current_period_end = None
    record.cancel_at_period_end = False
    record.payment_failed_at = None
    session.commit()
    return record


def current_plan(session: Session, user: CurrentUser, settings: Settings) -> str:
    """The user's plan for feature checks (complimentary Pro applied first)."""
    return effective_plan(ensure_promotional_subscription(session, user, settings))


def require_plan(
    session: Session, user: CurrentUser, settings: Settings, allowed: set[str], message: str
) -> str:
    """Reject the request with 402 unless the user's current plan includes the feature."""
    plan = effective_plan(ensure_promotional_subscription(session, user, settings))
    if plan not in allowed:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=message,
            headers={"X-Emerald-Premium": "required"},
        )
    return plan


def plaid_account_limit(record: SubscriptionModel | None) -> int | None:
    if not has_paid_access(record):
        return None
    return PLAID_ACCOUNT_LIMITS[record.plan_id]


def _customer_for_user(
    session: Session, user: CurrentUser, client: stripe.StripeClient, settings: Settings
) -> tuple[SubscriptionModel, str]:
    record = _get_or_create_subscription(session, user.owner_id)
    if record.stripe_customer_id:
        return record, record.stripe_customer_id
    customer = client.v1.customers.create(
        {
            "email": user.email,
            "metadata": {"owner_id": user.owner_id},
        }
    )
    record.stripe_customer_id = customer.id
    session.commit()
    return record, customer.id


def trial_eligible(record: SubscriptionModel | None) -> bool:
    """One free trial per account: only for someone who has never had a Stripe subscription."""
    if record is None:
        return True
    return not getattr(record, "stripe_subscription_id", None) and not has_paid_access(record)


def _customer_had_subscription(client: stripe.StripeClient, customer_id: str) -> bool:
    """Stripe's own record, in case the local one was reset (any status counts, canceled too)."""
    existing = client.v1.subscriptions.list({"customer": customer_id, "status": "all", "limit": 1})
    return bool(existing.data)


def _checkout_session_params(
    settings: Settings,
    request: CheckoutRequest,
    user: CurrentUser,
    customer_id: str,
    price_id: str,
    trial: bool = False,
) -> dict[str, Any]:
    subscription_data: dict[str, Any] = {
        "metadata": {"owner_id": user.owner_id, "plan_id": request.plan_id, "channel": request.channel}
    }
    if trial:
        subscription_data["trial_period_days"] = TRIAL_DAYS
        # The card is always collected; if it is removed before the trial ends, cancel rather than bill.
        subscription_data["trial_settings"] = {"end_behavior": {"missing_payment_method": "cancel"}}
    return {
        "mode": "subscription",
        # Require a card even when nothing is due today (the trial case).
        "payment_method_collection": "always",
        "customer": customer_id,
        "client_reference_id": user.owner_id,
        "metadata": {"owner_id": user.owner_id, "plan_id": request.plan_id, "channel": request.channel},
        "line_items": [{"price": price_id, "quantity": 1}],
        "subscription_data": subscription_data,
        "success_url": f"{settings.stripe_billing_return_url.rstrip('/')}/?billing=success",
        "cancel_url": f"{settings.stripe_billing_return_url.rstrip('/')}/?billing=cancelled",
        # Standard Checkout is the intended payment path for Emerald. Managed
        # Payments requires tax codes on every product and is not configured
        # for this account yet.
        "managed_payments": {"enabled": False},
        "integration_identifier": _integration_identifier(),
    }


@router.get("/subscription")
def get_subscription(
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    record = ensure_promotional_subscription(session, user, settings)
    usage = _plan_usage(session, user, effective_plan(record))
    if record is None:
        return {
            "plan_id": "basic",
            "effective_plan_id": "basic",
            "status": "inactive",
            "interval": None,
            "cancel_at_period_end": False,
            "trial_eligible": True,
            "trial_days": TRIAL_DAYS,
            "has_billing_portal": False,
            "usage": usage,
        }
    return {
        "plan_id": record.plan_id,
        "effective_plan_id": effective_plan(record),
        "status": record.status,
        "interval": record.interval,
        # While status is "trialing", this is the day the trial ends and the first charge is due.
        "current_period_end": record.current_period_end.isoformat() if record.current_period_end else None,
        "cancel_at_period_end": record.cancel_at_period_end,
        "trial_eligible": trial_eligible(record),
        "trial_days": TRIAL_DAYS,
        # Cancel, change card or plan, and see invoices in Stripe's billing portal.
        "has_billing_portal": bool(
            getattr(record, "stripe_customer_id", None) and getattr(record, "stripe_subscription_id", None)
        ),
        "usage": usage,
    }


def _plan_usage(session: Session, user: CurrentUser, plan_id: str) -> dict[str, dict[str, int | str | None]]:
    """How much of each plan allowance is used (limit None means unlimited)."""
    limits = limits_for(plan_id)
    return {
        "accounts": {"used": account_count(session), "limit": limits.total_accounts},
        "statement_imports": {
            "used": usage_count(session, user.owner_id, STATEMENT_IMPORTS),
            "limit": limits.statement_imports_per_month,
        },
        "ai_analyses": {
            "used": usage_count(session, user.owner_id, AI_ANALYSES),
            "limit": limits.ai_analyses_per_month,
        },
        "chat_prompts": chat_prompt_usage(session, user.owner_id, plan_id),
    }


@router.post("/checkout")
def create_checkout_session(
    request: CheckoutRequest,
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    if request.plan_id not in PLAN_IDS or request.interval not in {"month", "year"}:
        raise HTTPException(status_code=400, detail="Choose a valid Plus or Pro billing option.")
    price_id = _configured_price(settings, request.plan_id, request.interval)
    if not price_id:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Stripe price is not configured for {request.plan_id} {request.interval} billing.",
        )

    try:
        client = _stripe_client(settings)
        record, customer_id = _customer_for_user(session, user, client, settings)
        trial = trial_eligible(record) and not _customer_had_subscription(client, customer_id)
        checkout = client.v1.checkout.sessions.create(
            _checkout_session_params(settings, request, user, customer_id, price_id, trial=trial)
        )
    except stripe.error.StripeError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Stripe could not start checkout. Please retry shortly.",
        ) from exc
    if not checkout.url:
        raise HTTPException(status_code=502, detail="Stripe did not return a checkout URL.")
    return {"url": checkout.url, "trial": trial}


@router.post("/portal")
def create_portal_session(
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    client = _stripe_client(settings)
    record = session.get(SubscriptionModel, user.owner_id)
    if record is None or not record.stripe_customer_id:
        raise HTTPException(status_code=400, detail="Start a paid subscription before opening billing management.")
    try:
        params: dict[str, Any] = {"customer": record.stripe_customer_id, "return_url": settings.stripe_billing_return_url}
        # Use the Dashboard default if there is one, otherwise the active configuration made by
        # scripts/configure_stripe_portal.py (configurations made through the API are not default).
        configs = client.v1.billing_portal.configurations.list({"active": True, "limit": 10}).data
        chosen = next((config for config in configs if config.is_default), configs[0] if configs else None)
        if chosen is not None:
            params["configuration"] = chosen.id
        portal = client.v1.billing_portal.sessions.create(params)
    except stripe.error.StripeError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Stripe could not open billing management. Please retry shortly.",
        ) from exc
    return {"url": portal.url}


def _sync_subscription(session: Session, subscription: Any, owner_id: str | None = None) -> None:
    customer_id = subscription.get("customer")
    record = None
    if customer_id:
        record = session.scalar(
            select(SubscriptionModel).where(SubscriptionModel.stripe_customer_id == customer_id)
        )
    if record is None and owner_id:
        record = session.get(SubscriptionModel, owner_id)
    if record is None:
        return
    items = (subscription.get("items") or {}).get("data") or []
    first_item = items[0] if items else {}
    recurring = (first_item.get("price") or {}).get("recurring") or {}
    record.stripe_customer_id = customer_id or record.stripe_customer_id
    record.stripe_subscription_id = subscription.get("id")
    record.plan_id = (subscription.get("metadata") or {}).get("plan_id", record.plan_id)
    record.status = subscription.get("status", "inactive")
    record.interval = recurring.get("interval")
    # Newer Stripe API versions keep the period end on the subscription item.
    period_end = subscription.get("current_period_end") or first_item.get("current_period_end")
    record.current_period_end = datetime.fromtimestamp(period_end, UTC) if period_end else None
    record.cancel_at_period_end = bool(subscription.get("cancel_at_period_end", False))
    if record.status != "past_due":
        record.payment_failed_at = None


@webhook_router.post("/webhook", include_in_schema=False)
async def stripe_webhook(request: Request, settings: Settings = Depends(get_settings)) -> dict[str, bool]:
    webhook_secret = settings.resolved_stripe_webhook_secret
    if not webhook_secret:
        raise HTTPException(status_code=503, detail="Stripe webhook signing secret is not configured.")
    payload = await request.body()
    signature = request.headers.get("stripe-signature", "")
    try:
        stripe.Webhook.construct_event(payload, signature, webhook_secret)
    except (ValueError, stripe.error.SignatureVerificationError) as exc:
        raise HTTPException(status_code=400, detail="Invalid Stripe webhook.") from exc
    # The signature is verified; work with the event as plain JSON. (Stripe's
    # library objects are not dicts since v12 and have no .get().)
    event = json.loads(payload)

    from sqlalchemy.orm import Session as UnscopedSession

    with UnscopedSession(bind=engine, autoflush=False) as session:
        event_type = event["type"]
        obj = event["data"]["object"]
        if event_type == "checkout.session.completed":
            customer_id = obj.get("customer")
            subscription_id = obj.get("subscription")
            owner_id = obj.get("client_reference_id") or obj.get("metadata", {}).get("owner_id")
            record = None
            if customer_id:
                record = session.scalar(select(SubscriptionModel).where(SubscriptionModel.stripe_customer_id == customer_id))
            if record is None and owner_id:
                record = session.get(SubscriptionModel, owner_id)
            if record is not None:
                record.stripe_customer_id = customer_id
                record.stripe_subscription_id = subscription_id
                record.plan_id = (obj.get("metadata") or {}).get("plan_id", record.plan_id)
                if subscription_id and settings.resolved_stripe_secret_key:
                    subscription = stripe.StripeClient(settings.resolved_stripe_secret_key).v1.subscriptions.retrieve(subscription_id)
                    _sync_subscription(session, subscription.to_dict(), owner_id)
        elif event_type.startswith("customer.subscription."):
            _sync_subscription(session, obj)
        elif event_type == "invoice.payment_failed":
            customer_id = obj.get("customer")
            record = session.scalar(select(SubscriptionModel).where(SubscriptionModel.stripe_customer_id == customer_id))
            if record:
                record.status = "past_due"
                record.payment_failed_at = datetime.now(UTC)
        elif event_type == "invoice.paid":
            customer_id = obj.get("customer")
            record = session.scalar(select(SubscriptionModel).where(SubscriptionModel.stripe_customer_id == customer_id))
            if record and record.status == "past_due":
                record.status = "active"
                record.payment_failed_at = None
        session.commit()
    return {"received": True}
