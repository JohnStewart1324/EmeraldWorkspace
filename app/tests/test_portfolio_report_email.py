from unittest.mock import patch

import pytest
from botocore.exceptions import ClientError
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.authentication import CurrentUser, get_current_user
from app.core.config import Settings, get_settings
from app.infrastructure.email.ses_mailer import SesMailer
from app.infrastructure.email.html_sanitizer import sanitize_email_html
from app.interfaces.api.routes import portfolio


def _client(user: CurrentUser) -> TestClient:
    app = FastAPI()
    app.include_router(portfolio.router, prefix="/api")
    app.dependency_overrides[get_current_user] = lambda: user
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
