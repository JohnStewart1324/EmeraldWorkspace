"""Admin dashboard: all-time visitors, logins today and each user's last login."""

from datetime import UTC, datetime, timedelta

from app.interfaces.api.routes import admin
from app.tests.test_user_isolation import authenticated_api, engine  # noqa: F401 (fixtures)


def _bearer(token, subject, **claims):
    return {"Authorization": f"Bearer {token(subject, **claims)}"}


def _summary(client, token, settings, monkeypatch, users):
    monkeypatch.setattr(settings, "analytics_admin_emails", ["owner@example.com"])
    monkeypatch.setattr(admin, "_list_cognito_users", lambda _settings: users)
    monkeypatch.setattr(admin, "_stripe_price_amounts", lambda _settings: {})
    response = client.get(
        "/api/admin/analytics/summary",
        headers=_bearer(token, "owner", email="owner@example.com", email_verified=True),
    )
    assert response.status_code == 200
    return response.json()


def test_logins_are_counted_per_user_and_shown_with_the_last_time(authenticated_api, engine, monkeypatch):  # noqa: F811
    client, token, settings = authenticated_api
    monkeypatch.setattr(admin, "engine", engine)

    assert client.post("/api/activity/login", headers=_bearer(token, "alice")).status_code == 204
    assert client.post("/api/activity/login", headers=_bearer(token, "alice")).status_code == 204
    assert client.post("/api/activity/login").status_code == 401

    data = _summary(client, token, settings, monkeypatch, [
        {"sub": "alice", "email": "alice@example.com"},
        {"sub": "bob", "email": "bob@example.com"},
    ])
    assert data["metrics"]["logins_today"] == 1
    by_email = {user["email"]: user for user in data["users"]}
    assert by_email["alice@example.com"]["last_login_at"] is not None
    assert by_email["alice@example.com"]["login_count"] == 2
    assert by_email["bob@example.com"]["last_login_at"] is None


BROWSER = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"


def test_visitors_are_told_apart_by_the_gateway_client_ip(authenticated_api, engine, monkeypatch):  # noqa: F811
    client, token, settings = authenticated_api
    monkeypatch.setattr(admin, "engine", engine)
    monkeypatch.setattr(admin, "VISITOR_COUNT_START", datetime(2020, 1, 1, tzinfo=UTC))
    event = {"event_name": "page_view", "path": "/", "session_id": "session-0000000001"}
    # Behind the gateway every request shares the gateway's x-forwarded-for address.
    for client_ip in ["203.0.113.5", "198.51.100.7", "203.0.113.5"]:
        response = client.post(
            "/api/analytics/events", json=event,
            headers={"x-client-ip": client_ip, "x-forwarded-for": "10.0.0.1", "user-agent": BROWSER},
        )
        assert response.status_code == 202

    data = _summary(client, token, settings, monkeypatch, [])
    assert data["metrics"]["all_time_visitors"] == 2
    assert data["metrics"]["unique_ips"] == 2


def test_sign_ins_count_each_real_sign_in_once_and_sign_ups_come_from_cognito(authenticated_api, engine, monkeypatch):  # noqa: F811
    client, token, settings = authenticated_api
    monkeypatch.setattr(admin, "engine", engine)
    first_sign_in = int(datetime.now(UTC).timestamp()) - 600
    # One sign-in opened in two tabs, then a fresh sign-in later.
    for auth_time in [first_sign_in, first_sign_in, first_sign_in + 300]:
        assert client.post("/api/activity/login", headers=_bearer(token, "alice", auth_time=auth_time)).status_code == 204

    now = datetime.now(UTC)
    data = _summary(client, token, settings, monkeypatch, [
        {"sub": "alice", "email": "alice@example.com", "created_at": now - timedelta(days=2)},
        {"sub": "carol", "email": "carol@example.com", "created_at": now - timedelta(days=200)},
    ])
    assert data["metrics"]["signins"] == 2
    assert data["metrics"]["signups"] == 1
    assert data["metrics"]["active_users"] == 1


def test_visitors_cannot_post_sign_in_or_import_events(authenticated_api, engine, monkeypatch):  # noqa: F811
    client, _token, _settings = authenticated_api
    monkeypatch.setattr(admin, "engine", engine)
    for event_name in ["sign_in_completed", "sign_up_completed", "import_completed"]:
        response = client.post("/api/analytics/events", json={"event_name": event_name, "path": "/", "session_id": "session-0000000001"})
        assert response.status_code == 422


def test_bots_are_not_counted_and_one_phone_on_rotating_ipv6_counts_once(authenticated_api, engine, monkeypatch):  # noqa: F811
    client, token, settings = authenticated_api
    monkeypatch.setattr(admin, "engine", engine)
    monkeypatch.setattr(admin, "VISITOR_COUNT_START", datetime(2020, 1, 1, tzinfo=UTC))
    event = {"event_name": "page_view", "path": "/", "session_id": "session-0000000001"}
    visits = [
        ("2600:1700:abcd:1234:1111:2222:3333:4444", BROWSER),  # a phone...
        ("2600:1700:abcd:1234:9999:8888:7777:6666", BROWSER),  # ...after its address rotated
        ("66.249.66.1", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"),
        ("54.1.2.3", "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 HeadlessChrome/120.0 Safari/537.36"),
        ("52.1.2.3", "python-requests/2.32"),
        ("52.1.2.4", ""),
    ]
    for client_ip, user_agent in visits:
        response = client.post("/api/analytics/events", json=event, headers={"x-client-ip": client_ip, "user-agent": user_agent})
        assert response.status_code == 202

    data = _summary(client, token, settings, monkeypatch, [])
    assert data["metrics"]["all_time_visitors"] == 1


def test_visits_before_the_counting_start_are_ignored(authenticated_api, engine, monkeypatch):  # noqa: F811
    client, token, settings = authenticated_api
    monkeypatch.setattr(admin, "engine", engine)
    monkeypatch.setattr(admin, "VISITOR_COUNT_START", datetime.now(UTC) + timedelta(hours=1))
    client.post(
        "/api/analytics/events",
        json={"event_name": "page_view", "path": "/", "session_id": "session-0000000001"},
        headers={"x-client-ip": "203.0.113.9", "user-agent": BROWSER},
    )
    data = _summary(client, token, settings, monkeypatch, [])
    assert data["metrics"]["all_time_visitors"] == 0


def test_traffic_sources_count_visitors_and_credit_new_accounts(authenticated_api, engine, monkeypatch):  # noqa: F811
    client, token, settings = authenticated_api
    monkeypatch.setattr(admin, "engine", engine)
    visits = [
        ("203.0.113.5", "session-reddit-0001", "reddit"),
        ("203.0.113.5", "session-reddit-0002", "reddit"),
        ("198.51.100.7", "session-hn-00000001", "hackernews"),
        ("198.51.100.9", "session-direct-0001", None),
    ]
    for client_ip, session_id, source in visits:
        event = {"event_name": "page_view", "path": "/", "session_id": session_id}
        if source:
            event["source"] = source
        response = client.post("/api/analytics/events", json=event, headers={"x-client-ip": client_ip, "user-agent": BROWSER})
        assert response.status_code == 202
    started = {"event_name": "sign_up_started", "path": "/sign-up", "session_id": "session-reddit-0002", "source": "reddit"}
    assert client.post("/api/analytics/events", json=started, headers={"user-agent": BROWSER}).status_code == 202

    # Alice's first time in the app is her sign-up; later visits are not counted again.
    assert client.post("/api/activity/login?source=reddit", headers=_bearer(token, "alice")).status_code == 204
    assert client.post("/api/activity/login?source=reddit", headers=_bearer(token, "alice")).status_code == 204
    assert client.post("/api/activity/login", headers=_bearer(token, "bob")).status_code == 204

    sources = {row["source"]: row for row in _summary(client, token, settings, monkeypatch, [])["traffic_sources"]}
    assert sources["reddit"] == {"source": "reddit", "visitors": 1, "visits": 2, "opened_demo": 0, "sign_ups_started": 1, "sign_ups": 1}
    assert sources["hackernews"]["visitors"] == 1 and sources["hackernews"]["sign_ups"] == 0
    assert sources["direct"]["sign_ups"] == 1
    assert sources["not recorded"]["visits"] == 1


def test_traffic_source_accepts_only_short_lowercase_labels(authenticated_api, engine, monkeypatch):  # noqa: F811
    client, token, _settings = authenticated_api
    monkeypatch.setattr(admin, "engine", engine)
    for bad in ["Reddit", "https://evil.example/x", "<b>x</b>", "a" * 81]:
        event = {"event_name": "page_view", "path": "/", "session_id": "session-0000000001", "source": bad}
        assert client.post("/api/analytics/events", json=event, headers={"user-agent": BROWSER}).status_code == 422
    assert client.post("/api/activity/login?source=Not%20Valid", headers=_bearer(token, "alice")).status_code == 422


def test_free_trials_are_counted_apart_and_left_out_of_revenue(authenticated_api, engine, monkeypatch):  # noqa: F811
    from sqlalchemy.orm import Session

    from app.infrastructure.models import SubscriptionModel

    client, token, settings = authenticated_api
    monkeypatch.setattr(admin, "engine", engine)
    with Session(engine) as session:
        session.add_all([
            SubscriptionModel(owner_id="paying", plan_id="plus", status="active", interval="month"),
            SubscriptionModel(owner_id="trying-plus", plan_id="plus", status="trialing", interval="month"),
            SubscriptionModel(owner_id="trying-pro", plan_id="pro", status="trialing", interval="year"),
        ])
        session.commit()
    monkeypatch.setattr(settings, "analytics_admin_emails", ["owner@example.com"])
    monkeypatch.setattr(admin, "_list_cognito_users", lambda _settings: [])
    monkeypatch.setattr(admin, "_stripe_price_amounts", lambda _settings: {("plus", "month"): 9.99, ("pro", "year"): 199.0})
    response = client.get(
        "/api/admin/analytics/summary",
        headers=_bearer(token, "owner", email="owner@example.com", email_verified=True),
    )
    assert response.status_code == 200
    data = response.json()
    assert data["subscriptions"] == {"plus": 1, "pro": 0}
    assert data["trials"] == {"plus": 1, "pro": 1}
    assert data["revenue"]["monthly_recurring"] == 9.99
