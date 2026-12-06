"""Plan-limit emails: at most one a month, never after unsubscribing, never on Pro."""

import importlib.util
from datetime import UTC, datetime, timedelta
from pathlib import Path

from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from sqlalchemy import create_engine, inspect

from app.application import upgrade_reminders as reminders
from app.core.authentication import CurrentUser
from app.infrastructure.models import SubscriptionModel, UpgradeReminderModel
from app.infrastructure.user_session import UserSession
from app.interfaces.api.routes import email_preferences
from app.tests.test_user_isolation import authenticated_api, engine  # noqa: F401 (fixtures)

SECRET = "test-secret-key"


class FakeSettings:
    resolved_app_secret_key = SECRET
    support_mailing_address = "851 Corporate Center Drive, Pomona, CA"
    public_api_url = "https://api.example/"


def _send_log():
    sent = []

    def send(**email):
        sent.append(email)
        return "id"

    return sent, send


def _remind(engine, owner="alice", now=None, send=None):
    with UserSession(engine, owner_id=owner, autoflush=False) as session:
        return reminders.maybe_send_reminder(
            session, owner_id=owner, email=f"{owner}@example.com", settings=FakeSettings(), send=send, now=now
        )


def test_tokens_name_the_user_and_cannot_be_forged():
    token = reminders.optout_token("oidc:abc", SECRET)
    assert reminders.owner_from_token(token, SECRET) == "oidc:abc"
    assert reminders.owner_from_token(token, "another-secret") is None
    forged = reminders.optout_token("oidc:abc", SECRET).split(".")[1]
    assert reminders.owner_from_token(f"{reminders._b64(b'oidc:bob')}.{forged}", SECRET) is None
    for junk in ("", "abc", "!!!.###", "."):
        assert reminders.owner_from_token(junk, SECRET) is None


def test_sends_once_a_month_with_unsubscribe_links(engine):  # noqa: F811
    sent, send = _send_log()
    start = datetime(2026, 12, 1, tzinfo=UTC)
    assert _remind(engine, now=start, send=send) is True
    assert _remind(engine, now=start + timedelta(days=29), send=send) is False
    assert _remind(engine, now=start + timedelta(days=31), send=send) is True
    assert len(sent) == 2

    email = sent[0]
    assert email["to_address"] == "alice@example.com"
    assert "Basic plan" in email["subject"]
    assert "Plus" in email["text_body"] and "/?plans=1" in email["html_body"]
    assert email["unsubscribe_url"].startswith("https://www.emeraldworkspace.com/unsubscribe?token=")
    assert email["unsubscribe_url"] in email["text_body"]
    assert email["one_click_url"].startswith("https://api.example/api/email/unsubscribe?token=")
    assert "Pomona" in email["text_body"]


def test_no_email_after_opt_out_or_on_pro(engine):  # noqa: F811
    sent, send = _send_log()
    with UserSession(engine, owner_id="alice", autoflush=False) as session:
        reminders.opt_out(session, "alice")
        session.commit()
    assert _remind(engine, "alice", send=send) is False

    with UserSession(engine, owner_id="pro-user", autoflush=False) as session:
        session.add(SubscriptionModel(owner_id="pro-user", plan_id="pro", status="active"))
        session.commit()
    assert _remind(engine, "pro-user", send=send) is False

    with UserSession(engine, owner_id="plus-user", autoflush=False) as session:
        session.add(SubscriptionModel(owner_id="plus-user", plan_id="plus", status="active"))
        session.commit()
    assert _remind(engine, "plus-user", send=send) is True
    assert "Pro" in sent[-1]["text_body"]


def test_unsubscribe_endpoint(authenticated_api, engine, monkeypatch):  # noqa: F811
    client, _token, settings = authenticated_api
    monkeypatch.setattr(type(settings), "resolved_app_secret_key", property(lambda _self: SECRET))
    monkeypatch.setattr(
        email_preferences, "_open_session", lambda owner: UserSession(engine, owner_id=owner, autoflush=False)
    )
    token = reminders.optout_token("oidc:alice", SECRET)

    assert client.post(f"/api/email/unsubscribe?token={token}").json() == {"unsubscribed": True}
    # Clicking the link twice is fine.
    assert client.post(f"/api/email/unsubscribe?token={token}").status_code == 200
    with UserSession(engine, owner_id="oidc:alice", autoflush=False) as session:
        assert session.get(UpgradeReminderModel, "oidc:alice").opted_out is True

    bad = reminders.optout_token("oidc:alice", "wrong-secret")
    assert client.post(f"/api/email/unsubscribe?token={bad}").status_code == 400
    # Opening the link (GET, as email scanners do) changes nothing.
    assert client.get(f"/api/email/unsubscribe?token={token}").status_code == 405


def test_reaching_a_limit_triggers_the_email(authenticated_api, monkeypatch):  # noqa: F811
    client, token, settings = authenticated_api
    calls = []
    monkeypatch.setattr(email_preferences, "get_settings", lambda: settings)
    monkeypatch.setattr(email_preferences, "reminders_enabled", lambda _settings: True)
    monkeypatch.setattr(email_preferences, "_send_reminder", lambda user, _settings: calls.append(user))
    alice = {"Authorization": f"Bearer {token('alice', email='alice@example.com', email_verified=True)}"}

    def goal(goal_id):
        return {"id": goal_id, "name": "Trip", "target": "100.00", "created_at": "2026-12-01", "contributions": []}

    assert client.put("/api/goals/one", json=goal("one"), headers=alice).status_code == 200
    assert calls == []
    assert client.put("/api/goals/two", json=goal("two"), headers=alice).status_code == 402
    assert [user.email for user in calls] == ["alice@example.com"]

    # No verified email, no message.
    bob = {"Authorization": f"Bearer {token('bob')}"}
    client.put("/api/goals/one", json=goal("one"), headers=bob)
    assert client.put("/api/goals/two", json=goal("two"), headers=bob).status_code == 402
    assert len(calls) == 1


def test_email_failures_never_reach_the_user(authenticated_api, monkeypatch):  # noqa: F811
    client, token, settings = authenticated_api
    monkeypatch.setattr(email_preferences, "get_settings", lambda: settings)
    monkeypatch.setattr(email_preferences, "reminders_enabled", lambda _settings: True)

    def broken(_user, _settings):
        raise RuntimeError("Resend is down")

    monkeypatch.setattr(email_preferences, "_send_reminder", broken)
    alice = {"Authorization": f"Bearer {token('alice', email='alice@example.com', email_verified=True)}"}
    body = {"name": "Trip", "target": "100.00", "created_at": "2026-12-01", "contributions": []}
    client.put("/api/goals/one", json={"id": "one", **body}, headers=alice)
    response = client.put("/api/goals/two", json={"id": "two", **body}, headers=alice)
    assert response.status_code == 402
    assert "Upgrade" in response.json()["detail"]


def test_checkout_records_where_the_upgrade_started():
    from app.interfaces.api.routes.billing import CheckoutRequest, _checkout_session_params

    class Settings:
        stripe_billing_return_url = "https://www.emeraldworkspace.com/"

    params = _checkout_session_params(
        Settings(), CheckoutRequest(plan_id="plus", channel="android_app"), CurrentUser("oidc:a"), "cus_1", "price_1"
    )
    assert params["metadata"]["channel"] == "android_app"
    assert params["subscription_data"]["metadata"]["channel"] == "android_app"
    assert CheckoutRequest(plan_id="plus").channel == "web"


def test_migration_creates_and_drops_the_table():
    path = Path(__file__).resolve().parents[2] / "alembic" / "versions" / "20261202_0034_add_upgrade_reminders.py"
    spec = importlib.util.spec_from_file_location("upgrade_reminder_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    scratch = create_engine("sqlite://")
    with scratch.begin() as conn:
        module.op = Operations(MigrationContext.configure(conn))
        module.upgrade()
        assert "upgrade_reminders" in inspect(conn).get_table_names()
        module.downgrade()
        assert "upgrade_reminders" not in inspect(conn).get_table_names()
