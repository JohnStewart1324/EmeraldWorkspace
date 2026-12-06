"""Unsubscribe from plan-limit emails, and the hook that sends them.

``POST /api/email/unsubscribe`` is public (it is reached from an email, often
without being signed in); the signed token in the link names the user. It is a
POST so that email scanners that open links cannot unsubscribe anyone, and it
also serves the RFC 8058 one-click ``List-Unsubscribe-Post`` request.
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Query, status
from starlette.concurrency import run_in_threadpool

from app.application.upgrade_reminders import maybe_send_reminder, opt_out, owner_from_token
from app.core.authentication import CurrentUser
from app.core.config import Settings, get_settings
from app.infrastructure.database import SessionLocal
from app.infrastructure.email.resend_mailer import ResendMailer

logger = logging.getLogger(__name__)

public_router = APIRouter(prefix="/email", tags=["email"])


def _open_session(owner_id: str):
    """An owner-scoped database session (replaced in tests)."""
    return SessionLocal(owner_id)


@public_router.post("/unsubscribe")
def unsubscribe(
    token: str = Query(..., min_length=10, max_length=400),
    settings: Settings = Depends(get_settings),
) -> dict[str, bool]:
    owner_id = owner_from_token(token, settings.resolved_app_secret_key)
    if owner_id is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This unsubscribe link isn't valid.")
    session = _open_session(owner_id)
    try:
        opt_out(session, owner_id)
        session.commit()
    finally:
        session.close()
    return {"unsubscribed": True}


def reminders_enabled(settings: Settings) -> bool:
    return bool(settings.resend_secret_arn and settings.report_email_from and settings.app_env == "production")


def _send_reminder(user: CurrentUser, settings: Settings) -> None:
    def send(*, to_address: str, subject: str, html_body: str, text_body: str, unsubscribe_url: str, one_click_url: str) -> str:
        mailer = ResendMailer(
            api_key=settings.resolved_resend_api_key,
            from_address=settings.report_email_from,
            reply_to=settings.support_email,
        )
        return mailer.send_html_email(
            to_address=to_address,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            extra_headers={
                "List-Unsubscribe": f"<{one_click_url}>, <{unsubscribe_url}>",
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
        )

    session = _open_session(user.owner_id)
    try:
        maybe_send_reminder(session, owner_id=user.owner_id, email=user.email or "", settings=settings, send=send)
    finally:
        session.close()


class PlanLimitEmailMiddleware:
    """After a request is refused for a plan limit (HTTP 402), email the user about upgrading.

    Runs once the response has gone out, so the user never waits for the email.
    Failures are logged and never affect the request.
    """

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        scope.setdefault("state", {})
        response_status = 0

        async def capture(message) -> None:
            nonlocal response_status
            if message["type"] == "http.response.start":
                response_status = message["status"]
            await send(message)

        await self.app(scope, receive, capture)
        if response_status != status.HTTP_402_PAYMENT_REQUIRED:
            return
        user = scope["state"].get("current_user")
        settings = get_settings()
        if not isinstance(user, CurrentUser) or user.local or not user.email or not reminders_enabled(settings):
            return
        try:
            await run_in_threadpool(_send_reminder, user, settings)
        except Exception:  # noqa: BLE001 - an email problem must never surface to the user
            logger.exception("Plan-limit email failed")
