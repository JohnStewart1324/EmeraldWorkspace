import json
from types import SimpleNamespace

import httpx
from unittest.mock import patch

import pytest
from botocore.exceptions import ClientError
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.authentication import CurrentUser, get_current_user
from app.core.config import Settings, get_settings
from app.infrastructure.email.ses_mailer import SesMailer
from app.infrastructure.email.html_sanitizer import sanitize_email_html
from app.interfaces.api.dependencies import get_db_session
from app.interfaces.api.routes import billing, portfolio


@pytest.fixture(autouse=True)
def plus_plan(monkeypatch):
    """Emailed reports need Plus or Pro; tests run as a Plus user unless they change it."""
    record = SimpleNamespace(plan_id="plus", status="active", payment_failed_at=None)
    monkeypatch.setattr(billing, "ensure_promotional_subscription", lambda *_args: record)
    return record


def _client(user: CurrentUser) -> TestClient:
    app = FastAPI()
    app.include_router(portfolio.router, prefix="/api")
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db_session] = lambda: None
    app.dependency_overrides[get_settings] = lambda: Settings(
        app_env="test",
        auth_mode="local",
        aws_region="us-east-2",
        report_email_from="",
    )
    return TestClient(app)


def test_email_portfolio_report_requires_signed_in_email():
    client = _client(CurrentUser(owner_id="local-desktop-user", local=True))
    response = client.post(
        "/api/portfolio/report/email",
        json={
            "subject": "Midas report",
            "html_body": "<p>hello</p>",
            "text_body": "hello",
        },
    )
    assert response.status_code == 400


def test_email_portfolio_report_sends_to_account_email():
    user = CurrentUser(owner_id="oidc:abc", email="owner@example.com")
    client = _client(user)
    with patch("app.interfaces.api.routes.portfolio.send_portfolio_report_email") as send:
        send.return_value = "msg-123"
        response = client.post(
            "/api/portfolio/report/email",
            json={
                "subject": "Midas report",
                "html_body": "<p>hello</p>",
                "text_body": "hello",
            },
        )
    assert response.status_code == 200
    assert response.json() == {"delivered_to": "owner@example.com", "message_id": "msg-123"}
    send.assert_called_once()
    assert send.call_args.kwargs["to_address"] == "owner@example.com"


@pytest.mark.parametrize("plan_id,status", [("basic", "inactive"), ("plus", "canceled"), ("pro", "incomplete")])
def test_email_portfolio_report_needs_a_current_plus_or_pro_plan(monkeypatch, plan_id, status):
    record = SimpleNamespace(plan_id=plan_id, status=status, payment_failed_at=None)
    monkeypatch.setattr(billing, "ensure_promotional_subscription", lambda *_args: record)
    client = _client(CurrentUser(owner_id="oidc:basic", email="owner@example.com"))
    with patch("app.interfaces.api.routes.portfolio.send_portfolio_report_email") as send:
        response = client.post(
            "/api/portfolio/report/email",
            json={"subject": "Report", "html_body": "<p>x</p>", "text_body": "x"},
        )
    assert response.status_code == 402
    assert response.headers["X-Emerald-Premium"] == "required"
    send.assert_not_called()


def test_email_portfolio_report_works_on_pro(monkeypatch):
    record = SimpleNamespace(plan_id="pro", status="active", payment_failed_at=None)
    monkeypatch.setattr(billing, "ensure_promotional_subscription", lambda *_args: record)
    client = _client(CurrentUser(owner_id="oidc:pro", email="owner@example.com"))
    with patch("app.interfaces.api.routes.portfolio.send_portfolio_report_email", return_value="m"):
        response = client.post(
            "/api/portfolio/report/email",
            json={"subject": "Report", "html_body": "<p>x</p>", "text_body": "x"},
        )
    assert response.status_code == 200


def test_ses_mailer_maps_rejection_errors():
    client = type("SesClient", (), {})()
    client.send_email = lambda **kwargs: (_ for _ in ()).throw(
        ClientError(
            {"Error": {"Code": "MessageRejected", "Message": "Email not verified"}},
            "SendEmail",
        )
    )
    mailer = SesMailer(region="us-east-2", client=client)
    with pytest.raises(RuntimeError, match="verified"):
        mailer.send_html_email(
            to_address="owner@example.com",
            subject="Hi",
            html_body="<p>x</p>",
            text_body="x",
        )


def test_report_html_sanitizer_keeps_formatting_and_removes_active_content():
    sanitized = sanitize_email_html(
        '<p style="color:green" onclick="alert(1)">Hello</p>'
        '<script>steal()</script><a href="javascript:alert(1)">link</a>'
    )
    assert "<p style=\"color:green\">Hello</p>" in sanitized
    assert "script" not in sanitized
    assert "onclick" not in sanitized
    assert "javascript:" not in sanitized


def test_report_subject_line_breaks_are_removed_and_sends_are_rate_limited():
    from app.core.rate_limit import report_email_limiter

    report_email_limiter.reset()
    client = _client(CurrentUser(owner_id="oidc:limited", email="owner@example.com"))
    body = {"subject": "Report\r\nBcc: someone@example.com", "html_body": "<p>x</p>", "text_body": "x"}
    try:
        with patch("app.interfaces.api.routes.portfolio.send_portfolio_report_email") as send:
            send.return_value = "msg"
            statuses = [client.post("/api/portfolio/report/email", json=body).status_code for _ in range(11)]
        assert statuses[:10] == [200] * 10
        assert statuses[10] == 429
        assert send.call_args.kwargs["subject"] == "Report Bcc: someone@example.com"
        # Another user still has their own allowance.
        other = _client(CurrentUser(owner_id="oidc:other", email="other@example.com"))
        with patch("app.interfaces.api.routes.portfolio.send_portfolio_report_email") as send:
            send.return_value = "msg"
            assert other.post("/api/portfolio/report/email", json=body).status_code == 200
    finally:
        report_email_limiter.reset()


def _resend(handler):
    from app.infrastructure.email.resend_mailer import ResendMailer

    client = httpx.Client(transport=httpx.MockTransport(handler))
    return ResendMailer(
        api_key="re_test", from_address="Emerald <reports@emeraldworkspace.com>", reply_to="help@example.com", client=client
    )


def test_resend_mailer_posts_the_report():
    seen = {}

    def handler(request):
        seen["auth"] = request.headers["Authorization"]
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, json={"id": "resend-1"})

    message_id = _resend(handler).send_html_email(
        to_address="owner@example.com", subject="Report", html_body="<p>x</p>", text_body="x"
    )
    assert message_id == "resend-1"
    assert seen["auth"] == "Bearer re_test"
    assert seen["body"]["to"] == ["owner@example.com"]
    assert seen["body"]["from"] == "Emerald <reports@emeraldworkspace.com>"
    assert seen["body"]["reply_to"] == "help@example.com"


def test_resend_mailer_reports_rate_limit_plainly():
    with pytest.raises(RuntimeError, match="limit"):
        _resend(lambda request: httpx.Response(429, json={"message": "quota"})).send_html_email(
            to_address="a@example.com", subject="s", html_body="h", text_body="t"
        )


def test_resend_mailer_reports_rejection():
    with pytest.raises(RuntimeError, match="domain is not verified"):
        _resend(lambda request: httpx.Response(403, json={"message": "domain is not verified"})).send_html_email(
            to_address="a@example.com", subject="s", html_body="h", text_body="t"
        )


def test_report_uses_resend_when_a_key_is_configured():
    with patch("app.infrastructure.email.resend_mailer.ResendMailer.send_html_email", return_value="r-1") as resend, patch(
        "app.infrastructure.email.ses_mailer.SesMailer.send_html_email"
    ) as ses:
        from app.infrastructure.email.ses_mailer import send_portfolio_report_email

        result = send_portfolio_report_email(
            region="us-east-2", to_address="a@example.com", subject="s", html_body="h", text_body="t",
            from_address="Emerald <reports@emeraldworkspace.com>", resend_api_key="re_x",
        )
    assert result == "r-1"
    resend.assert_called_once()
    ses.assert_not_called()


def test_resend_secret_accepts_json_or_plain(monkeypatch):
    for raw in ['{"resend-api-key": "re_abc"}', "re_abc"]:
        settings = Settings(resend_secret_arn="arn:x")
        monkeypatch.setattr(Settings, "_resolved_secret", lambda self, arn, fallback, name, raw=raw: raw)
        assert settings.resolved_resend_api_key == "re_abc"
    assert Settings(resend_secret_arn="").resolved_resend_api_key == ""
