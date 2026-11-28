"""The Cognito custom email sender must deliver codes through Resend and never leak them."""

import importlib.util
import json
import logging
from pathlib import Path

import pytest

SOURCE = Path(__file__).resolve().parents[2] / "infra" / "cognito" / "email-sender" / "lambda_function.py"


class FakeSecrets:
    def __init__(self, value):
        self.value = value

    def get_secret_value(self, SecretId):
        return {"SecretString": self.value}


class FakeResponse:
    def __init__(self, body):
        self.body = body

    def read(self):
        return self.body

    def close(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


@pytest.fixture
def load(monkeypatch):
    monkeypatch.setenv("AWS_DEFAULT_REGION", "us-east-2")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    monkeypatch.setenv("SECRET_ID", "resend-api-key")
    monkeypatch.setenv("KEY_ARN", "arn:aws:kms:us-east-2:1:key/x")
    monkeypatch.setenv("FROM_ADDRESS", "Emerald Workspace <no-reply@emeraldworkspace.com>")
    monkeypatch.setenv("REPLY_TO", "help@example.com")

    def _load(secret='{"resend-api-key": "re_test_key"}'):
        spec = importlib.util.spec_from_file_location("email_sender", SOURCE)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module.secrets = FakeSecrets(secret)
        module._decrypt = lambda ciphertext: b"654321"
        module.sent = []

        def fake_urlopen(request, timeout):
            module.sent.append({"headers": dict(request.header_items()), "body": json.loads(request.data)})
            return FakeResponse(b'{"id": "resend-msg-1"}')

        monkeypatch.setattr(module.urllib.request, "urlopen", fake_urlopen)
        return module

    return _load


def event(trigger="CustomEmailSender_SignUp", email="person@example.com", code="ZW5jcnlwdGVk"):
    return {
        "triggerSource": trigger,
        "userPoolId": "pool",
        "userName": "abc-123",
        "request": {"code": code, "userAttributes": {"email": email}},
    }


def test_sign_up_code_is_sent_through_resend(load):
    module = load()
    result = module.lambda_handler(event(), None)
    assert result["triggerSource"] == "CustomEmailSender_SignUp"
    [mail] = module.sent
    body = mail["body"]
    assert body["to"] == ["person@example.com"]
    assert body["from"] == "Emerald Workspace <no-reply@emeraldworkspace.com>"
    assert body["reply_to"] == "help@example.com"
    assert body["subject"] == "Your Emerald Workspace verification code"
    assert "654321" in body["html"] and "654321" in body["text"]
    assert mail["headers"]["Authorization"] == "Bearer re_test_key"


@pytest.mark.parametrize("secret", ["re_plain_key", '{"api_key": "re_plain_key"}'])
def test_plain_and_json_secrets_both_work(load, secret):
    module = load(secret)
    module.lambda_handler(event(), None)
    assert module.sent[0]["headers"]["Authorization"] == "Bearer re_plain_key"


@pytest.mark.parametrize(
    "trigger,subject",
    [
        ("CustomEmailSender_ResendCode", "Your Emerald Workspace verification code"),
        ("CustomEmailSender_ForgotPassword", "Reset your Emerald Workspace password"),
        ("CustomEmailSender_UpdateUserAttribute", "Confirm your new Emerald Workspace email"),
        ("CustomEmailSender_VerifyUserAttribute", "Your Emerald Workspace verification code"),
        ("CustomEmailSender_Authentication", "Your Emerald Workspace sign-in code"),
    ],
)
def test_each_code_trigger_has_its_own_email(load, trigger, subject):
    module = load()
    module.lambda_handler(event(trigger), None)
    assert module.sent[0]["body"]["subject"] == subject


def test_invitation_includes_username(load):
    module = load()
    module.lambda_handler(event("CustomEmailSender_AdminCreateUser"), None)
    assert "abc-123" in module.sent[0]["body"]["text"]


def test_unknown_trigger_is_skipped_without_sending(load):
    module = load()
    module.lambda_handler(event("CustomEmailSender_AccountTakeOverNotification", code=None), None)
    assert module.sent == []


def test_missing_email_fails_so_cognito_reports_it(load):
    module = load()
    with pytest.raises(RuntimeError):
        module.lambda_handler(event(email=""), None)


def test_code_and_address_are_never_logged(load, caplog):
    module = load()
    with caplog.at_level(logging.INFO):
        module.lambda_handler(event(), None)
    assert "654321" not in caplog.text
    assert "person@example.com" not in caplog.text


def test_html_is_escaped(load):
    module = load()
    module._decrypt = lambda ciphertext: b"<b>1</b>"
    module.lambda_handler(event(), None)
    assert "<b>1</b>" not in module.sent[0]["body"]["html"]


def test_resend_rejection_raises(load, monkeypatch):
    module = load()

    def failing(request, timeout):
        raise module.urllib.error.HTTPError(module.RESEND_URL, 429, "Too Many", {}, FakeResponse(b'{"message":"daily quota"}'))

    monkeypatch.setattr(module.urllib.request, "urlopen", failing)
    with pytest.raises(RuntimeError, match="429"):
        module.lambda_handler(event(), None)
