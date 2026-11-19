from datetime import UTC, datetime, timedelta
import hashlib
import hmac
from typing import Any, Literal

import boto3
import stripe
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, distinct, func, select
from sqlalchemy.orm import Session

from app.core.authentication import CurrentUser, get_current_user, is_configured_admin, require_admin_user
from app.core.config import Settings, get_settings
from app.infrastructure.database import engine
from app.infrastructure.models import AnalyticsEventModel, SubscriptionModel

router = APIRouter(prefix="/admin", tags=["admin"])
analytics_router = APIRouter(prefix="/analytics", tags=["analytics"])
ALLOWED_EVENTS = {"page_view", "sign_in_started", "sign_in_completed", "sign_up_started", "sign_up_completed", "import_completed", "report_exported", "admin_viewed"}
ANALYTICS_RETENTION_DAYS = 365 * 5


class AnalyticsEventRequest(BaseModel):
    event_name: str = Field(min_length=1, max_length=80)
    # Public endpoint: accept only a site path (no scheme, host, spaces or markup)
    # so the admin dashboard cannot be filled with arbitrary text.
    path: str = Field(min_length=1, max_length=200, pattern=r"^/[A-Za-z0-9/_.~%-]*$")
    session_id: str = Field(min_length=16, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")

    @field_validator("event_name")
    @classmethod
    def validate_event_name(cls, value: str) -> str:
        if value not in ALLOWED_EVENTS:
            raise ValueError("Unsupported analytics event.")
        return value


def _cognito_pool_id(settings: Settings) -> str:
    configured = getattr(settings, "cognito_user_pool_id", "").strip()
    return configured or settings.oidc_issuer.rstrip("/").rsplit("/", 1)[-1]


def _list_cognito_users(settings: Settings) -> list[dict[str, Any]]:
    pool_id = _cognito_pool_id(settings)
    if not pool_id:
        raise HTTPException(503, "Cognito user pool is not configured on the server.")
    try:
        client = boto3.client("cognito-idp", region_name=settings.aws_region)
        users: list[dict[str, Any]] = []
        token: str | None = None
        while True:
            request: dict[str, Any] = {"UserPoolId": pool_id, "Limit": 60}
            if token:
                request["PaginationToken"] = token
            response = client.list_users(**request)
            for user in response.get("Users", []):
                attributes = {item["Name"]: item.get("Value", "") for item in user.get("Attributes", [])}
                users.append({
                    "username": user.get("Username"), "email": attributes.get("email"),
                    "sub": attributes.get("sub"), "status": user.get("UserStatus"),
                    "enabled": user.get("Enabled"), "created_at": user.get("UserCreateDate"),
                    "last_modified_at": user.get("UserLastModifiedDate"),
                })
            token = response.get("PaginationToken")
            if not token:
                unique_users: dict[str, dict[str, Any]] = {}
                for user in users:
                    email = (user.get("email") or user.get("username") or "").strip()
                    key = email.casefold() if email else f"username:{user.get('username', '')}"
                    unique_users.setdefault(key, user)
                return list(unique_users.values())
    except Exception as exc:
        if exc.__class__.__name__ in {"ClientError", "NoCredentialsError", "BotoCoreError"}:
            raise HTTPException(502, "Cognito users are temporarily unavailable.") from exc
        raise


def _stripe_price_amounts(settings: Settings) -> dict[tuple[str, str], float]:
    """Return configured Stripe prices in dollars, keyed by plan and interval."""
    if not settings.resolved_stripe_secret_key:
        return {}
    configured = {
        ("plus", "month"): settings.stripe_price_plus_monthly,
        ("plus", "year"): settings.stripe_price_plus_annual,
        ("pro", "month"): settings.stripe_price_pro_monthly,
        ("pro", "year"): settings.stripe_price_pro_annual,
    }
    client = stripe.StripeClient(settings.resolved_stripe_secret_key)
    amounts: dict[tuple[str, str], float] = {}
    for key, price_id in configured.items():
        if not price_id:
            continue
        try:
            price = client.v1.prices.retrieve(price_id)
            unit_amount = price.get("unit_amount") if isinstance(price, dict) else getattr(price, "unit_amount", None)
            if unit_amount is not None:
                amounts[key] = float(unit_amount) / 100
        except stripe.error.StripeError:
            continue
    return amounts


def _visitor_ip_hash(request: Request, settings: Settings) -> str | None:
    forwarded = request.headers.get("x-forwarded-for", "")
    ip_address = forwarded.split(",", 1)[0].strip() if forwarded else (request.client.host if request.client else "")
    if not ip_address:
        return None
    return hmac.new(settings.resolved_app_secret_key.encode("utf-8"), ip_address.encode("utf-8"), hashlib.sha256).hexdigest()


@analytics_router.post("/events", status_code=202)
def record_analytics_event(request: Request, event: AnalyticsEventRequest, settings: Settings = Depends(get_settings)) -> dict[str, bool]:
    # Deliberately unauthenticated: this records public landing-page activity.
    with Session(bind=engine, autoflush=False) as session:
        cutoff = datetime.now(UTC) - timedelta(days=ANALYTICS_RETENTION_DAYS)
        session.execute(delete(AnalyticsEventModel).where(AnalyticsEventModel.created_at < cutoff))
        session.add(AnalyticsEventModel(**event.model_dump(), ip_hash=_visitor_ip_hash(request, settings)))
        session.commit()
    return {"accepted": True}


@router.get("/me")
def get_admin_status(
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, bool]:
    """Whether to show admin tools; the admin endpoints still enforce access themselves."""
    return {"is_admin": not user.local and is_configured_admin(user, settings)}


@router.get("/analytics/summary")
def get_analytics_summary(
    period: Literal["7d", "30d", "90d"] = Query("30d"),
    _: CurrentUser = Depends(require_admin_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    start = datetime.now(UTC) - timedelta(days=int(period[:-1]))
    with Session(bind=engine, autoflush=False) as session:
        cutoff = datetime.now(UTC) - timedelta(days=ANALYTICS_RETENTION_DAYS)
        session.execute(delete(AnalyticsEventModel).where(AnalyticsEventModel.created_at < cutoff))
        session.commit()
        base = select(AnalyticsEventModel).where(AnalyticsEventModel.created_at >= start)
        events = session.scalars(base).all()
        event_counts = dict(session.execute(select(AnalyticsEventModel.event_name, func.count()).where(AnalyticsEventModel.created_at >= start).group_by(AnalyticsEventModel.event_name)).all())
        page_counts = session.execute(select(AnalyticsEventModel.path, func.count()).where(AnalyticsEventModel.created_at >= start, AnalyticsEventModel.event_name == "page_view").group_by(AnalyticsEventModel.path).order_by(func.count().desc()).limit(10)).all()
        daily_counts = session.execute(select(func.date(AnalyticsEventModel.created_at), func.count()).where(AnalyticsEventModel.created_at >= start, AnalyticsEventModel.event_name == "page_view").group_by(func.date(AnalyticsEventModel.created_at)).order_by(func.date(AnalyticsEventModel.created_at))).all()
        visitors = session.scalar(select(func.count(distinct(AnalyticsEventModel.session_id))).where(AnalyticsEventModel.created_at >= start)) or 0
        unique_ips = session.scalar(select(func.count(distinct(AnalyticsEventModel.ip_hash))).where(AnalyticsEventModel.created_at >= start, AnalyticsEventModel.event_name == "page_view", AnalyticsEventModel.ip_hash.is_not(None))) or 0
        subscription_rows = session.execute(
            select(SubscriptionModel.plan_id, SubscriptionModel.interval, func.count())
            .where(SubscriptionModel.status.in_({"active", "trialing"}), SubscriptionModel.plan_id.in_({"plus", "pro"}))
            .group_by(SubscriptionModel.plan_id, SubscriptionModel.interval)
        ).all()
    users = _list_cognito_users(settings)
    price_amounts = _stripe_price_amounts(settings)
    plan_counts = {"plus": 0, "pro": 0}
    monthly_revenue = {"plus": 0.0, "pro": 0.0}
    for plan_id, interval, count in subscription_rows:
        if plan_id not in plan_counts:
            continue
        plan_counts[plan_id] += count
        amount = price_amounts.get((plan_id, interval or ""), 0.0)
        monthly_revenue[plan_id] += amount * count / (12 if interval == "year" else 1)
    total_monthly_revenue = sum(monthly_revenue.values())
    return {
        "site_id": "emeraldworkspace.com", "period": period, "user_count": len(users), "users": users,
        "metrics": {"visitors": visitors, "unique_ips": unique_ips, "pageviews": event_counts.get("page_view", 0), "events": len(events), "signups": event_counts.get("sign_up_completed", 0), "signins": event_counts.get("sign_in_completed", 0), "imports": event_counts.get("import_completed", 0), "exports": event_counts.get("report_exported", 0)},
        "subscriptions": {"plus": plan_counts["plus"], "pro": plan_counts["pro"]},
        "revenue": {"currency": "USD", "monthly_recurring": round(total_monthly_revenue, 2), "annualized": round(total_monthly_revenue * 12, 2), "by_plan": {"plus": round(monthly_revenue["plus"], 2), "pro": round(monthly_revenue["pro"], 2)}, "basis": "Active Stripe subscriptions; annual plans normalized to a monthly equivalent."},
        "event_counts": [{"event": key, "count": value} for key, value in sorted(event_counts.items(), key=lambda item: item[1], reverse=True)],
        "top_pages": [{"page": path, "views": count} for path, count in page_counts],
        "daily_pageviews": [{"date": str(day), "views": count} for day, count in daily_counts],
    }
