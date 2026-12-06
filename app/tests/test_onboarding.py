"""Welcome questions: private per user, only known answers, counted on the admin page."""

import importlib.util
from pathlib import Path

from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from sqlalchemy import create_engine, inspect

from app.interfaces.api.routes import admin
from app.tests.test_user_isolation import authenticated_api, engine  # noqa: F401 (fixtures)


def _bearer(token, subject, **claims):
    return {"Authorization": f"Bearer {token(subject, **claims)}"}


def test_answers_are_saved_per_user_and_private(authenticated_api):  # noqa: F811
    client, token, _settings = authenticated_api
    alice, bob = _bearer(token, "alice"), _bearer(token, "bob")

    assert client.get("/api/onboarding", headers=alice).json()["status"] is None
    saved = client.put("/api/onboarding", headers=alice, json={
        "status": "completed",
        "answers": {"goals": ["budget", "track_investments", "budget"], "heard_from": ["reddit"], "accounts": []},
    })
    assert saved.status_code == 200
    assert saved.json()["answers"] == {"goals": ["budget", "track_investments"], "heard_from": ["reddit"]}

    assert client.get("/api/onboarding", headers=alice).json()["status"] == "completed"
    assert client.get("/api/onboarding", headers=bob).json() == {"status": None, "answers": {}, "updated_at": None}
    assert client.get("/api/onboarding").status_code == 401


def test_only_known_questions_and_answers_are_accepted(authenticated_api):  # noqa: F811
    client, token, _settings = authenticated_api
    headers = _bearer(token, "alice")
    for body in (
        {"status": "completed", "answers": {"favourite_colour": ["green"]}},
        {"status": "completed", "answers": {"goals": ["<script>"]}},
        {"status": "completed", "answers": {"heard_from": ["reddit", "google"]}},
        {"status": "maybe", "answers": {}},
    ):
        assert client.put("/api/onboarding", headers=headers, json=body).status_code == 422


def test_skipping_stores_no_answers(authenticated_api):  # noqa: F811
    client, token, _settings = authenticated_api
    headers = _bearer(token, "alice")
    response = client.put("/api/onboarding", headers=headers, json={"status": "skipped", "answers": {"goals": ["budget"]}})
    assert response.json()["status"] == "skipped"
    assert response.json()["answers"] == {}


def test_admin_summary_counts_answers(authenticated_api, engine, monkeypatch):  # noqa: F811
    client, token, settings = authenticated_api
    monkeypatch.setattr(admin, "engine", engine)
    client.put("/api/onboarding", headers=_bearer(token, "alice"), json={"status": "completed", "answers": {"goals": ["budget", "net_worth"], "heard_from": ["reddit"]}})
    client.put("/api/onboarding", headers=_bearer(token, "bob"), json={"status": "completed", "answers": {"goals": ["budget"]}})
    client.put("/api/onboarding", headers=_bearer(token, "carol"), json={"status": "skipped"})

    monkeypatch.setattr(settings, "analytics_admin_emails", ["owner@example.com"])
    monkeypatch.setattr(admin, "_list_cognito_users", lambda _settings: [])
    monkeypatch.setattr(admin, "_stripe_price_amounts", lambda _settings: {})
    data = client.get("/api/admin/analytics/summary", headers=_bearer(token, "owner", email="owner@example.com", email_verified=True)).json()

    summary = data["onboarding"]
    assert (summary["completed"], summary["skipped"]) == (2, 1)
    goals = next(q for q in summary["questions"] if q["question"] == "goals")
    assert goals["answered"] == 2
    assert goals["answers"][0] == {"answer": "budget", "count": 2}
    heard = next(q for q in summary["questions"] if q["question"] == "heard_from")
    assert {"answer": "reddit", "count": 1} in heard["answers"]


def test_migration_creates_and_drops_the_table():
    path = Path(__file__).resolve().parents[2] / "alembic" / "versions" / "20261202_0033_add_onboarding_responses.py"
    spec = importlib.util.spec_from_file_location("onboarding_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    scratch = create_engine("sqlite://")
    with scratch.begin() as conn:
        module.op = Operations(MigrationContext.configure(conn))
        module.upgrade()
        assert "onboarding_responses" in inspect(conn).get_table_names()
        module.downgrade()
        assert "onboarding_responses" not in inspect(conn).get_table_names()
