"""What Emerald AI knows about Emerald itself: features, plans, and prices.

Limits come from PLAN_LIMITS (what the server enforces), so the assistant
never quotes numbers that differ from the product. Prices must match
frontend/src/lib/plans.ts and Stripe.
"""

from __future__ import annotations

from app.core.plan_limits import FREE_CHAT_PROMPTS, PLAN_LIMITS, PlanLimits, plan_name

PLAN_PRICES = {
    "basic": "free forever, no card required",
    "plus": "$9.99/month, or $99/year (about $8.25/month, save about 17%)",
    "pro": "$19.99/month, or $199/year (about $16.58/month, save about 17%)",
}

FEATURES = (
    "One private workspace for investment, checking, savings, credit card and loan accounts: "
    "portfolio overview with value history, holdings with daily gains, activity and spending by "
    "category, budgeting, savings goals, a FIRE (financial independence) planner, dividend and "
    "interest income, a subscriptions finder for recurring charges, savings interest and APY "
    "tracking, and statement reconciliation. Data comes from statement uploads (CSV, PDF, OFX/QFX "
    "from Fidelity, Chase, Schwab, Vanguard, E*TRADE, Bank of America, Wells Fargo, Capital One and "
    "more) or, on Plus and Pro, automatic bank and brokerage linking through Plaid. Emerald AI "
    "answers questions about the user's own data in plain language. Exports: CSV, PDF, JSON and "
    "an AI report; emailed reports on Plus and Pro; detailed Excel workbooks on Pro. Security: "
    "required multi-factor sign-in, Face ID / Touch ID passkeys, Google sign-in, encrypted "
    "storage, and Emerald never sells personal or financial data. Works on any device and can be "
    "installed to a phone's home screen like an app. Emerald is for adults: account holders must "
    "be 18 or older, and it is available to United States users only."
)


def _limits_line(limits: PlanLimits) -> str:
    parts = ["unlimited accounts" if limits.total_accounts is None else f"up to {limits.total_accounts} accounts"]
    parts.append(
        f"up to {limits.plaid_accounts} linked through Plaid" if limits.plaid_accounts else "statement uploads (no Plaid linking)"
    )
    parts.append(
        "unlimited statement imports"
        if limits.statement_imports_per_month is None
        else f"{limits.statement_imports_per_month} statement imports per month"
    )
    parts.append(
        f"{limits.chat_prompts_per_day} Emerald AI prompts per day"
        if limits.chat_prompts_per_day
        else f"{FREE_CHAT_PROMPTS} Emerald AI prompts to try"
    )
    parts.append(
        f"{limits.ai_analyses_per_month} AI portfolio analyses per month"
        if limits.ai_analyses_per_month
        else "one free AI portfolio breakdown per account"
    )
    parts.append("unlimited savings goals" if limits.savings_goals is None else f"{limits.savings_goals} savings goal")
    if limits.emailed_reports:
        parts.append("emailed reports")
    if limits.excel_export:
        parts.append("detailed Excel exports")
    return ", ".join(parts)


def product_facts_text(current_plan: str | None = None) -> str:
    plans = " ".join(
        f"{plan_name(plan_id)} ({PLAN_PRICES[plan_id]}): {_limits_line(limits)}."
        for plan_id, limits in PLAN_LIMITS.items()
    )
    current = (
        f" This user is currently on the {plan_name(current_plan)} plan."
        if current_plan in PLAN_LIMITS
        else ""
    )
    return (
        f"About Emerald: {FEATURES} Plans: {plans} A first Plus or Pro subscription starts with a "
        "14-day free trial (one per account); a card is required at checkout and is charged when the "
        "trial ends unless the subscription is cancelled before then. Paid plans renew automatically and can be "
        "cancelled any time in Manage Subscription > Manage billing; access continues to the end of the paid period; "
        "a full refund is available within 7 days of the first payment. Plans are managed in the app "
        f"under the View plans button or account settings > Manage Subscription.{current}"
    )
