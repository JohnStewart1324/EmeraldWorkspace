"""Email a user, at most once a month, when they reach a limit of their plan.

The email says which plan they are on, what the next plan adds, and links to
the plans page on the website (where upgrading works on every device, including
people who use the Android app). Every email carries a one-click unsubscribe
link; after it is used, no more of these emails are sent.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import html
import logging
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.infrastructure.models import SubscriptionModel, UpgradeReminderModel
from app.core.plan_limits import effective_plan, plan_name

logger = logging.getLogger(__name__)

REMINDER_INTERVAL = timedelta(days=30)
SITE_URL = "https://www.emeraldworkspace.com"
_TOKEN_PURPOSE = b"emerald-upgrade-reminder-optout:"

NEXT_PLAN = {
    "basic": (
        "Plus",
        [
            "Up to 10 accounts",
            "Link up to 2 bank or brokerage accounts with Plaid",
            "Unlimited statement imports",
            "20 Emerald AI prompts a day",
            "Unlimited savings goals",
        ],
    ),
    "plus": (
        "Pro",
        [
            "Unlimited accounts",
            "Up to 8 Plaid-linked accounts",
            "100 Emerald AI prompts a day",
            "30 AI portfolio analyses a month",
            "Detailed Excel exports",
        ],
    ),
}


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def optout_token(owner_id: str, secret: str) -> str:
    """A link-safe token naming the user, signed so nobody can unsubscribe someone else."""
    signature = hmac.new(secret.encode(), _TOKEN_PURPOSE + owner_id.encode(), hashlib.sha256).digest()
    return f"{_b64(owner_id.encode())}.{_b64(signature[:20])}"


def owner_from_token(token: str, secret: str) -> str | None:
    """The owner id a token was made for, or None when it is malformed or not ours."""
    try:
        encoded_owner, _, encoded_signature = token.partition(".")
        owner_id = _unb64(encoded_owner).decode()
        signature = _unb64(encoded_signature)
    except (ValueError, UnicodeDecodeError):
        return None
    if not owner_id or len(owner_id) > 128:
        return None
    expected = hmac.new(secret.encode(), _TOKEN_PURPOSE + owner_id.encode(), hashlib.sha256).digest()[:20]
    return owner_id if hmac.compare_digest(signature, expected) else None


def opt_out(session: Session, owner_id: str) -> None:
    """Stop plan-limit emails for this user (the caller commits)."""
    record = session.get(UpgradeReminderModel, owner_id)
    if record is None:
        session.add(UpgradeReminderModel(owner_id=owner_id, opted_out=True))
    else:
        record.opted_out = True


def build_email(plan_id: str, unsubscribe_url: str, mailing_address: str) -> tuple[str, str, str]:
    """Subject, HTML body and text body for the plan-limit email."""
    current = plan_name(plan_id)
    next_name, features = NEXT_PLAN[plan_id]
    plans_url = f"{SITE_URL}/?plans=1"
    subject = f"You've reached a limit on your Emerald {current} plan"
    intro = (
        f"You just reached one of the limits of your {current} plan. "
        f"Everything you've added is safe. To get more room, {next_name} includes:"
    )
    text = "\n".join(
        [
            intro,
            "",
            *[f"- {feature}" for feature in features],
            "",
            f"Compare plans and upgrade on the website: {plans_url}",
            "",
            "You're getting this because you reached a plan limit in Emerald. We send it at most once a month.",
            f"Stop these emails: {unsubscribe_url}",
            f"Emerald Workspace, {mailing_address}",
        ]
    )
    items = "".join(f"<li style=\"margin:4px 0\">{html.escape(feature)}</li>" for feature in features)
    body = f"""<!doctype html>
<html><body style="margin:0;background:#f4f8f6;font-family:Arial,Helvetica,sans-serif;color:#15231c">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;border:1px solid #d6e6dd">
<tr><td style="padding:28px 28px 8px"><p style="margin:0;color:#13734e;font-weight:bold;font-size:15px">Emerald</p>
<h1 style="margin:14px 0 10px;font-size:21px;line-height:1.3">{html.escape(subject)}</h1>
<p style="margin:0 0 10px;font-size:15px;line-height:1.5">{html.escape(intro)}</p>
<ul style="margin:0 0 18px;padding-left:20px;font-size:15px;line-height:1.5">{items}</ul>
<p style="margin:0 0 24px"><a href="{html.escape(plans_url)}" style="display:inline-block;background:#13734e;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:999px">Compare plans</a></p>
</td></tr>
<tr><td style="padding:0 28px 24px;font-size:12px;line-height:1.5;color:#5b6b63">
You're getting this because you reached a plan limit in Emerald. We send it at most once a month.
<a href="{html.escape(unsubscribe_url)}" style="color:#5b6b63">Stop these emails</a>.<br>
Emerald Workspace, {html.escape(mailing_address)}
</td></tr></table></td></tr></table></body></html>"""
    return subject, body, text


def maybe_send_reminder(
    session: Session,
    *,
    owner_id: str,
    email: str,
    settings: Settings,
    send: Callable[..., str],
    now: datetime | None = None,
) -> bool:
    """Send the plan-limit email unless the user opted out, is on Pro, or had one this month.

    ``send`` takes to_address, subject, html_body, text_body and the unsubscribe URL.
    Returns True when an email was sent.
    """
    now = now or datetime.now(UTC)
    plan_id = effective_plan(session.get(SubscriptionModel, owner_id))
    if plan_id not in NEXT_PLAN:
        return False
    record = session.get(UpgradeReminderModel, owner_id, with_for_update=True)
    if record is not None:
        last = record.last_sent_at
        if last is not None and last.tzinfo is None:
            last = last.replace(tzinfo=UTC)
        if record.opted_out or (last is not None and now - last < REMINDER_INTERVAL):
            return False
        record.last_sent_at = now
    else:
        session.add(UpgradeReminderModel(owner_id=owner_id, last_sent_at=now, opted_out=False))
    try:
        # Claim this month's email before sending, so two requests at once send one email.
        session.commit()
    except IntegrityError:
        session.rollback()
        return False
    token = optout_token(owner_id, settings.resolved_app_secret_key)
    unsubscribe_url = f"{SITE_URL}/unsubscribe?token={token}"
    subject, html_body, text_body = build_email(plan_id, unsubscribe_url, settings.support_mailing_address)
    send(
        to_address=email,
        subject=subject,
        html_body=html_body,
        text_body=text_body,
        unsubscribe_url=unsubscribe_url,
        one_click_url=f"{settings.public_api_url.rstrip('/')}/api/email/unsubscribe?token={token}",
    )
    return True
