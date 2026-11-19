"""Plan allowances that need the database: monthly usage counts and account limits."""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.plan_limits import FREE_CHAT_PROMPTS, PlanLimitReached, effective_plan, limits_for, plan_name
from app.core.time import eastern_date
from app.infrastructure.models import AccountModel, PlanUsageModel, PortfolioAIUsageModel, SubscriptionModel

STATEMENT_IMPORTS = "statement_imports"
AI_ANALYSES = "ai_analyses"

# Set on a session to cap how many accounts it may hold; every account the
# portfolio writer creates (statement imports and Plaid) checks it.
ACCOUNT_LIMIT_KEY = "account_limit"
PLAN_ID_KEY = "plan_id"


def current_period() -> str:
    """The calendar month allowances reset on, in US Eastern time (e.g. "2026-11")."""
    return eastern_date().strftime("%Y-%m")


def stored_plan(session: Session, owner_id: str) -> str:
    """The owner's current plan from their stored subscription (for work outside a request)."""
    return effective_plan(session.get(SubscriptionModel, owner_id))


def usage_count(session: Session, owner_id: str, usage_key: str, period: str | None = None) -> int:
    row = session.get(PlanUsageModel, (owner_id, usage_key, period or current_period()))
    return row.count if row else 0


def add_usage(session: Session, owner_id: str, usage_key: str, amount: int = 1) -> int:
    """Add to this month's count (the caller commits) and return the new total."""
    period = current_period()
    row = session.scalar(
        select(PlanUsageModel)
        .where(
            PlanUsageModel.owner_id == owner_id,
            PlanUsageModel.usage_key == usage_key,
            PlanUsageModel.period == period,
        )
        .with_for_update()
    )
    if row is None:
        row = PlanUsageModel(owner_id=owner_id, usage_key=usage_key, period=period, count=0)
        session.add(row)
    row.count += amount
    return row.count


def chat_prompt_usage(session: Session, owner_id: str, plan_id: str) -> dict[str, int | str]:
    """Emerald AI prompts used against the plan: per day on Plus/Pro, in total on Basic."""
    row = session.get(PortfolioAIUsageModel, (owner_id, "chat"))
    daily_limit = limits_for(plan_id).chat_prompts_per_day
    if daily_limit is not None:
        used = row.chat_prompts_used_today if row and row.chat_prompt_date == eastern_date() else 0
        return {"used": used, "limit": daily_limit, "period": "day"}
    used = row.free_chat_prompts_used if row else 0
    return {"used": used, "limit": FREE_CHAT_PROMPTS, "period": "total"}


def apply_account_limit(session: Session, plan_id: str) -> None:
    """Cap the accounts this session may create at what the plan includes."""
    session.info[ACCOUNT_LIMIT_KEY] = limits_for(plan_id).total_accounts
    session.info[PLAN_ID_KEY] = plan_id


def account_count(session: Session) -> int:
    """Accounts the session's owner holds (the session is owner-scoped)."""
    return session.scalar(select(func.count()).select_from(AccountModel)) or 0


def check_new_accounts(session: Session, new_accounts: int) -> None:
    """Raise if creating ``new_accounts`` would go past the session's account limit."""
    limit = session.info.get(ACCOUNT_LIMIT_KEY)
    if limit is None or new_accounts <= 0:
        return
    existing = account_count(session)
    if existing + new_accounts > limit:
        raise PlanLimitReached(account_limit_message(session.info.get(PLAN_ID_KEY, "basic"), limit))


def account_limit_message(plan_id: str, limit: int) -> str:
    name = plan_name(plan_id)
    upgrade = " Upgrade to add more." if plan_id != "pro" else ""
    return (
        f"Your {name} plan includes up to {limit} accounts. "
        f"Remove an account to add a new one.{upgrade}"
    )
