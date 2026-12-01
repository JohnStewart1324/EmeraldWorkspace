"""What each subscription plan includes, in one place.

The pricing page (frontend/src/lib/plans.ts) describes these same numbers; keep
the two in step. ``None`` means unlimited.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol

PAID_PLAN_IDS = frozenset({"plus", "pro"})
PAID_SUBSCRIPTION_STATUSES = frozenset({"active", "trialing"})
PAYMENT_GRACE_PERIOD = timedelta(days=7)


@dataclass(frozen=True)
class PlanLimits:
    total_accounts: int | None
    plaid_accounts: int
    statement_imports_per_month: int | None
    # Paid plans get a monthly allowance; Basic gets one free breakdown per account.
    ai_analyses_per_month: int | None
    # Paid plans get a daily allowance; Basic gets FREE_CHAT_PROMPTS in total.
    chat_prompts_per_day: int | None
    savings_goals: int | None
    emailed_reports: bool
    excel_export: bool


PLAN_LIMITS: dict[str, PlanLimits] = {
    "basic": PlanLimits(
        total_accounts=2,
        plaid_accounts=0,
        statement_imports_per_month=5,
        ai_analyses_per_month=None,
        chat_prompts_per_day=None,
        savings_goals=1,
        emailed_reports=False,
        excel_export=False,
    ),
    "plus": PlanLimits(
        total_accounts=10,
        plaid_accounts=2,
        statement_imports_per_month=None,
        ai_analyses_per_month=5,
        chat_prompts_per_day=20,
        savings_goals=None,
        emailed_reports=True,
        excel_export=False,
    ),
    "pro": PlanLimits(
        total_accounts=None,
        plaid_accounts=8,
        statement_imports_per_month=None,
        ai_analyses_per_month=30,
        chat_prompts_per_day=100,
        savings_goals=None,
        emailed_reports=True,
        excel_export=True,
    ),
}
FREE_CHAT_PROMPTS = 3


class SubscriptionLike(Protocol):
    plan_id: str
    status: str
    payment_failed_at: datetime | None


def has_paid_access(record: SubscriptionLike | Any | None) -> bool:
    """True while a Plus or Pro subscription is paid up (or within the payment grace period)."""
    if not record or record.plan_id not in PAID_PLAN_IDS:
        return False
    if record.status in PAID_SUBSCRIPTION_STATUSES:
        return True
    failed_at = record.payment_failed_at
    if record.status != "past_due" or not failed_at:
        return False
    if failed_at.tzinfo is None:
        failed_at = failed_at.replace(tzinfo=UTC)
    return datetime.now(UTC) - failed_at <= PAYMENT_GRACE_PERIOD


def effective_plan(record: SubscriptionLike | Any | None) -> str:
    """The plan whose features apply now: "basic" unless payment is current."""
    return record.plan_id if has_paid_access(record) else "basic"


def limits_for(plan_id: str) -> PlanLimits:
    return PLAN_LIMITS.get(plan_id, PLAN_LIMITS["basic"])


def plan_name(plan_id: str) -> str:
    return plan_id.title() if plan_id in PLAN_LIMITS else "Basic"


class PlanLimitReached(ValueError):
    """A request would go past what the user's plan includes. The message is shown to the user."""
