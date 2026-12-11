from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo
import hashlib
import ipaddress
import re
import hmac
from typing import Any, Literal

import boto3
import jwt
import stripe
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, distinct, func, select
from sqlalchemy.orm import Session

from app.core.authentication import CurrentUser, get_current_user, is_configured_admin, require_admin_user
from app.core.config import Settings, get_settings
from app.infrastructure.database import engine
from app.infrastructure.models import AnalyticsEventModel, ImportFileModel, OnboardingResponseModel, SubscriptionModel, UserLoginModel
from app.interfaces.api.routes.onboarding import QUESTIONS as ONBOARDING_QUESTIONS

router = APIRouter(prefix="/admin", tags=["admin"])
analytics_router = APIRouter(prefix="/analytics", tags=["analytics"])
activity_router = APIRouter(prefix="/activity", tags=["activity"])
# "Today" on the admin dashboard follows the operator's time zone.
ADMIN_TIME_ZONE = ZoneInfo("America/Los_Angeles")
# Events the public endpoint accepts. Sign-ins, sign-ups and imports are counted
# on the server from authenticated records, so visitors cannot inflate them.
# Steps inside the sign-up screen, in order, so the admin panel shows where people stop.
SIGN_UP_STEPS = (
    "sign_up_started", "sign_up_google_started", "sign_up_submitted", "sign_up_rejected",
    "sign_up_email_confirmed", "sign_up_mfa_setup_shown",
)
ALLOWED_EVENTS = {"page_view", "sign_in_started", "report_exported", "admin_viewed", *SIGN_UP_STEPS}
ANALYTICS_RETENTION_DAYS = 365 * 5
# A traffic source is a short lowercase label such as "reddit", "hackernews" or "google".
SOURCE_PATTERN = r"^[a-z0-9][a-z0-9._-]{0,79}$"
# Visitor counts start here: earlier records hashed the gateway's address and
# included bots, so they cannot tell people apart.
VISITOR_COUNT_START = datetime(2026, 11, 19, 16, 15, tzinfo=UTC)
# Search engines, ad reviewers and link previews run the page like a browser.
BOT_USER_AGENT = re.compile(
    r"bot|crawl|spider|slurp|preview|scan|monitor|headless|lighthouse|pagespeed|"
    r"facebookexternalhit|embedly|quora link|whatsapp|telegram|discord|skype|"
    r"python|curl|wget|httpclient|okhttp|go-http|java/|node-fetch|axios|postman|"
    r"phantom|selenium|puppeteer|playwright|chrome-lighthouse|google-inspectiontool|"
    r"adsbot|mediapartners|feedfetcher|apis-google|bingpreview|yandex|baidu|duckduck|petal|"
    r"semrush|ahrefs|mj12|dotbot|bytespider|gptbot|claude|perplexity|ccbot|amazonbot|applebot",
    re.IGNORECASE,
)


class AnalyticsEventRequest(BaseModel):
    event_name: str = Field(min_length=1, max_length=80)
    # Public endpoint: accept only a site path (no scheme, host, spaces or markup)
    # so the admin dashboard cannot be filled with arbitrary text.
    path: str = Field(min_length=1, max_length=200, pattern=r"^/[A-Za-z0-9/_.~%-]*$")
    session_id: str = Field(min_length=16, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")
    source: str | None = Field(default=None, max_length=80, pattern=SOURCE_PATTERN)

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


def _visitor_ip(request: Request) -> str:
    # The API gateway overwrites x-client-ip with the caller's real address, so
    # visitors cannot set it. Behind the gateway, x-forwarded-for holds the
    # gateway's own address, which made every visitor look the same.
    client_ip = request.headers.get("x-client-ip", "").strip()
    if client_ip:
        return client_ip
    forwarded = request.headers.get("x-forwarded-for", "")
    return forwarded.split(",", 1)[0].strip() if forwarded else (request.client.host if request.client else "")


def is_bot_user_agent(user_agent: str) -> bool:
    return not user_agent.strip() or bool(BOT_USER_AGENT.search(user_agent))


def visitor_network(ip_text: str) -> str:
    """Phones and home networks rotate IPv6 addresses within one /64 network, so
    one device would otherwise count as many visitors."""
    try:
        address = ipaddress.ip_address(ip_text)
    except ValueError:
        return ip_text
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped is not None:
            return str(address.ipv4_mapped)
        return str(ipaddress.ip_network(f"{address}/64", strict=False))
    return str(address)


def _visitor_ip_hash(request: Request, settings: Settings) -> str | None:
    raw_ip = _visitor_ip(request)
    ip_address = visitor_network(raw_ip) if raw_ip else ""
    if not ip_address:
        return None
    return hmac.new(settings.resolved_app_secret_key.encode("utf-8"), ip_address.encode("utf-8"), hashlib.sha256).hexdigest()


@analytics_router.post("/events", status_code=202)
def record_analytics_event(request: Request, event: AnalyticsEventRequest, settings: Settings = Depends(get_settings)) -> dict[str, bool]:
    # Deliberately unauthenticated: this records public landing-page activity.
    if is_bot_user_agent(request.headers.get("user-agent", "")):
        return {"accepted": True}
    with Session(bind=engine, autoflush=False) as session:
        cutoff = datetime.now(UTC) - timedelta(days=ANALYTICS_RETENTION_DAYS)
        session.execute(delete(AnalyticsEventModel).where(AnalyticsEventModel.created_at < cutoff))
        session.add(AnalyticsEventModel(**event.model_dump(), ip_hash=_visitor_ip_hash(request, settings)))
        session.commit()
    return {"accepted": True}


def owner_id_for_subject(settings: Settings, subject: str) -> str:
    """The owner id get_current_user derives from a Cognito user's sub."""
    return "oidc:" + hashlib.sha256(f"{settings.oidc_issuer}\0{subject}".encode()).hexdigest()


def _sign_in_marker(request: Request, owner_id: str) -> str | None:
    """One id per actual sign-in: the ID token's auth_time stays the same across refreshes."""
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        return None
    try:
        # get_current_user has already verified this token; only read auth_time here.
        claims = jwt.decode(header[7:].strip(), options={"verify_signature": False})
    except jwt.PyJWTError:
        return None
    auth_time = claims.get("auth_time")
    if not isinstance(auth_time, int | float):
        return None
    digest = hashlib.sha256(f"{owner_id}:{int(auth_time)}".encode()).hexdigest()
    return f"signin-{digest[:48]}"


@activity_router.post("/login", status_code=204)
def record_login(
    request: Request,
    source: str | None = Query(None, max_length=80, pattern=SOURCE_PATTERN),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> None:
    """Called once when a signed-in person opens the app; feeds the admin dashboard."""
    if user.local:
        return None
    now = datetime.now(UTC)
    marker = _sign_in_marker(request, user.owner_id)
    with Session(bind=engine, autoflush=False) as session:
        # Count each real sign-in once, however many tabs or reloads follow it.
        if marker and not session.scalar(
            select(AnalyticsEventModel.id).where(
                AnalyticsEventModel.event_name == "sign_in_completed",
                AnalyticsEventModel.session_id == marker,
            ).limit(1)
        ):
            session.add(AnalyticsEventModel(
                event_name="sign_in_completed", path="/", session_id=marker,
                ip_hash=_visitor_ip_hash(request, settings),
            ))
        row = session.get(UserLoginModel, user.owner_id)
        if row is None:
            session.add(UserLoginModel(owner_id=user.owner_id, first_login_at=now, last_login_at=now, login_count=1))
            # A person's first time in the app is a new account: credit it to where they came from.
            session.add(AnalyticsEventModel(
                event_name="sign_up_completed", path="/",
                session_id=f"signup-{hashlib.sha256(user.owner_id.encode()).hexdigest()[:48]}",
                ip_hash=_visitor_ip_hash(request, settings), source=source or "direct",
            ))
        else:
            row.last_login_at = now
            row.login_count = (row.login_count or 0) + 1
        session.commit()
    return None


def _onboarding_summary(rows: list[Any]) -> dict[str, Any]:
    """Counts of each welcome-question answer, in the order the questions are asked."""
    completed = [answers or {} for status, answers in rows if status == "completed"]
    questions = []
    for question, (_multiple, options) in ONBOARDING_QUESTIONS.items():
        counts = {option: 0 for option in options}
        answered = 0
        for answers in completed:
            chosen = [option for option in answers.get(question, []) if option in counts]
            answered += bool(chosen)
            for option in chosen:
                counts[option] += 1
        questions.append({
            "question": question, "answered": answered,
            "answers": sorted(({"answer": option, "count": count} for option, count in counts.items()), key=lambda row: row["count"], reverse=True),
        })
    return {"completed": len(completed), "skipped": sum(1 for status, _ in rows if status == "skipped"), "questions": questions}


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
        unique_ips = session.scalar(select(func.count(distinct(AnalyticsEventModel.ip_hash))).where(AnalyticsEventModel.created_at >= max(start, VISITOR_COUNT_START), AnalyticsEventModel.event_name == "page_view", AnalyticsEventModel.ip_hash.is_not(None))) or 0
        all_time_visitors = session.scalar(select(func.count(distinct(AnalyticsEventModel.ip_hash))).where(AnalyticsEventModel.created_at >= VISITOR_COUNT_START, AnalyticsEventModel.event_name == "page_view", AnalyticsEventModel.ip_hash.is_not(None))) or 0
        today_start = datetime.now(ADMIN_TIME_ZONE).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(UTC)
        imports = session.scalar(select(func.count()).select_from(ImportFileModel).where(ImportFileModel.imported_at >= start, ImportFileModel.status == "imported")) or 0
        active_users = session.scalar(select(func.count()).select_from(UserLoginModel).where(UserLoginModel.last_login_at >= start)) or 0
        logins_today = session.scalar(select(func.count()).select_from(UserLoginModel).where(UserLoginModel.last_login_at >= today_start)) or 0
        last_logins = {owner_id: (last, count) for owner_id, last, count in session.execute(select(UserLoginModel.owner_id, UserLoginModel.last_login_at, UserLoginModel.login_count)).all()}
        source_rows = session.execute(
            select(
                AnalyticsEventModel.source,
                func.count(distinct(AnalyticsEventModel.ip_hash)).filter(AnalyticsEventModel.event_name == "page_view"),
                func.count(distinct(AnalyticsEventModel.session_id)).filter(AnalyticsEventModel.event_name == "page_view"),
                # Visits that opened the live demo (a page load of /demo).
                func.count(distinct(AnalyticsEventModel.session_id)).filter(
                    AnalyticsEventModel.event_name == "page_view",
                    (AnalyticsEventModel.path == "/demo") | AnalyticsEventModel.path.like("/demo/%"),
                ),
                func.count(distinct(AnalyticsEventModel.session_id)).filter(AnalyticsEventModel.event_name == "sign_up_started"),
                func.count().filter(AnalyticsEventModel.event_name == "sign_up_completed"),
            )
            .where(AnalyticsEventModel.created_at >= start, AnalyticsEventModel.event_name.in_({"page_view", "sign_up_started", "sign_up_completed"}))
            .group_by(AnalyticsEventModel.source)
        ).all()
        funnel_rows = session.execute(
            select(
                AnalyticsEventModel.source,
                *(func.count(distinct(AnalyticsEventModel.session_id)).filter(AnalyticsEventModel.event_name == step) for step in SIGN_UP_STEPS),
                func.count().filter(AnalyticsEventModel.event_name == "sign_up_completed"),
            )
            .where(AnalyticsEventModel.created_at >= start, AnalyticsEventModel.event_name.in_({*SIGN_UP_STEPS, "sign_up_completed"}))
            .group_by(AnalyticsEventModel.source)
        ).all()
        onboarding_rows = session.execute(
            select(OnboardingResponseModel.status, OnboardingResponseModel.answers).where(OnboardingResponseModel.updated_at >= start)
        ).all()
        subscription_rows = session.execute(
            select(SubscriptionModel.plan_id, SubscriptionModel.interval, SubscriptionModel.status, func.count())
            .where(SubscriptionModel.status.in_({"active", "trialing"}), SubscriptionModel.plan_id.in_({"plus", "pro"}))
            .group_by(SubscriptionModel.plan_id, SubscriptionModel.interval, SubscriptionModel.status)
        ).all()
    onboarding = _onboarding_summary(onboarding_rows)
    users = _list_cognito_users(settings)
    signups = sum(1 for user in users if isinstance(user.get("created_at"), datetime) and user["created_at"] >= start)
    for user in users:
        login = last_logins.get(owner_id_for_subject(settings, user["sub"])) if user.get("sub") else None
        user["last_login_at"] = login[0] if login else None
        user["login_count"] = login[1] if login else 0
    price_amounts = _stripe_price_amounts(settings)
    plan_counts = {"plus": 0, "pro": 0}
    # Free trials have not paid yet, so they are counted apart and left out of revenue.
    trial_counts = {"plus": 0, "pro": 0}
    monthly_revenue = {"plus": 0.0, "pro": 0.0}
    for plan_id, interval, sub_status, count in subscription_rows:
        if plan_id not in plan_counts:
            continue
        if sub_status == "trialing":
            trial_counts[plan_id] += count
            continue
        plan_counts[plan_id] += count
        amount = price_amounts.get((plan_id, interval or ""), 0.0)
        monthly_revenue[plan_id] += amount * count / (12 if interval == "year" else 1)
    total_monthly_revenue = sum(monthly_revenue.values())
    return {
        "site_id": "emeraldworkspace.com", "period": period, "user_count": len(users), "users": users,
        "visitor_count_start": VISITOR_COUNT_START.isoformat(),
        "metrics": {"visitors": visitors, "unique_ips": unique_ips, "all_time_visitors": all_time_visitors, "logins_today": logins_today, "pageviews": event_counts.get("page_view", 0), "events": len(events), "signups": signups, "signins": event_counts.get("sign_in_completed", 0), "active_users": active_users, "imports": imports, "exports": event_counts.get("report_exported", 0)},
        "subscriptions": {"plus": plan_counts["plus"], "pro": plan_counts["pro"]},
        "trials": {"plus": trial_counts["plus"], "pro": trial_counts["pro"]},
        "revenue": {"currency": "USD", "monthly_recurring": round(total_monthly_revenue, 2), "annualized": round(total_monthly_revenue * 12, 2), "by_plan": {"plus": round(monthly_revenue["plus"], 2), "pro": round(monthly_revenue["pro"], 2)}, "basis": "Active paid Stripe subscriptions (free trials excluded); annual plans normalized to a monthly equivalent."},
        "event_counts": [{"event": key, "count": value} for key, value in sorted(event_counts.items(), key=lambda item: item[1], reverse=True)],
        "top_pages": [{"page": path, "views": count} for path, count in page_counts],
        # Visitors (sessions) reaching each sign-up step, by source. "completed" is the first sign-in.
        "sign_up_funnel": sorted(
            (
                {"source": row[0] or "not recorded", **{step.removeprefix("sign_up_"): row[index + 1] for index, step in enumerate(SIGN_UP_STEPS)}, "completed": row[-1]}
                for row in funnel_rows
            ),
            key=lambda row: (row["started"], row["completed"]),
            reverse=True,
        ),
        "traffic_sources": sorted(
            (
                {"source": source or "not recorded", "visitors": visitors, "visits": visits, "opened_demo": opened_demo, "sign_ups_started": started, "sign_ups": completed}
                for source, visitors, visits, opened_demo, started, completed in source_rows
            ),
            key=lambda row: (row["sign_ups"], row["visitors"], row["visits"]),
            reverse=True,
        ),
        "daily_pageviews": [{"date": str(day), "views": count} for day, count in daily_counts],
        "onboarding": onboarding,
    }
