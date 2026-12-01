from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.interfaces.api.routes import integrations


def test_signed_data_ready_webhook_routes_using_the_body_item_id(monkeypatch) -> None:
    """Plaid puts event routing data in its signed JSON body, not its JWT."""

    synced_item_ids: list[tuple[str, bool]] = []

    class VerifiedProvider:
        def __init__(self, _settings) -> None:
            pass

        def verify_webhook(self, _body: bytes, _token: str) -> dict[str, str]:
            # These are the verification claims that the provider returns;
            # deliberately omit webhook event fields to mirror Plaid's JWT.
            return {"request_body_sha256": "verified"}

    monkeypatch.setattr(integrations, "PlaidFidelityAccessProvider", VerifiedProvider)
    monkeypatch.setattr(
        integrations,
        "_sync_webhook_item",
        lambda item_id, full_history=False: synced_item_ids.append((item_id, full_history)),
    )

    app = FastAPI()
    app.include_router(integrations.webhook_router, prefix="/api")
    app.dependency_overrides[get_settings] = lambda: object()
    with TestClient(app) as client:
        response = client.post(
            "/api/integrations/fidelity/webhook",
            headers={"Plaid-Verification": "verified-signature"},
            json={
                "item_id": "item-from-signed-body",
                "webhook_type": "HOLDINGS",
                "webhook_code": "DEFAULT_UPDATE",
            },
        )

    assert response.status_code == 200
    assert response.json() == {"received": True}
    assert synced_item_ids == [("item-from-signed-body", False)]


def test_investment_historical_update_webhook_triggers_sync(monkeypatch) -> None:
    synced_item_ids: list[tuple[str, bool]] = []

    class VerifiedProvider:
        def __init__(self, _settings) -> None:
            pass

        def verify_webhook(self, _body: bytes, _token: str) -> dict[str, str]:
            return {"request_body_sha256": "verified"}

    monkeypatch.setattr(integrations, "PlaidFidelityAccessProvider", VerifiedProvider)
    monkeypatch.setattr(
        integrations,
        "_sync_webhook_item",
        lambda item_id, full_history=False: synced_item_ids.append((item_id, full_history)),
    )

    app = FastAPI()
    app.include_router(integrations.webhook_router, prefix="/api")
    app.dependency_overrides[get_settings] = lambda: object()
    with TestClient(app) as client:
        response = client.post(
            "/api/integrations/fidelity/webhook",
            headers={"Plaid-Verification": "verified-signature"},
            json={
                "item_id": "item-with-history",
                "webhook_type": "INVESTMENTS_TRANSACTIONS",
                "webhook_code": "HISTORICAL_UPDATE",
            },
        )

    assert response.status_code == 200
    assert response.json() == {"received": True}
    assert synced_item_ids == [("item-with-history", True)]


def _fake_sync_environment(monkeypatch, owner_id="owner-123", started=None, release=None):
    import threading
    from types import SimpleNamespace

    calls: list[tuple[str, str, bool]] = []
    sessions: list[str] = []
    limits: list[tuple[int | None, int | None]] = []
    plan = {"id": "pro"}
    _fake_sync_environment.limits = limits
    _fake_sync_environment.plan = plan

    class FakeSession:
        def __init__(self, owner: str) -> None:
            sessions.append(owner)
            self.owner = owner
            self.info: dict = {}

        def close(self) -> None:
            pass

    class FakeService:
        def __init__(self, session) -> None:
            self.session = session

        def sync_connection_by_item_id(
            self, item_id: str, full_history: bool = False, max_accounts: int | None = None
        ):
            limits.append((max_accounts, self.session.info.get("account_limit")))
            calls.append((self.session.owner, item_id, full_history))
            if started is not None:
                started.set()
            if release is not None:
                release.wait(5)
            return SimpleNamespace(holdings=1, transactions=2)

    monkeypatch.setattr(integrations, "_owner_for_plaid_item", lambda item_id: owner_id)
    monkeypatch.setattr(integrations, "SessionLocal", FakeSession)
    monkeypatch.setattr(integrations, "stored_plan", lambda _session, _owner: plan["id"])
    monkeypatch.setattr(integrations, "get_fidelity_integration_service", FakeService)
    return calls, sessions, threading


def test_webhook_sync_runs_in_the_connection_owners_scoped_session(monkeypatch) -> None:
    calls, sessions, _ = _fake_sync_environment(monkeypatch)

    integrations._sync_webhook_item("item-1")
    integrations._plaid_sync_executor.submit(lambda: None).result(5)
    _wait_until_idle("item-1")

    assert sessions == ["owner-123"]
    assert calls == [("owner-123", "item-1", False)]
    # Pro: up to 8 Plaid accounts and no limit on total accounts.
    assert _fake_sync_environment.limits == [(8, None)]


def test_webhook_sync_is_skipped_once_the_plan_is_no_longer_paid(monkeypatch) -> None:
    calls, sessions, _ = _fake_sync_environment(monkeypatch)
    _fake_sync_environment.plan["id"] = "basic"

    integrations._sync_webhook_item("item-1")
    integrations._plaid_sync_executor.submit(lambda: None).result(5)
    _wait_until_idle("item-1")

    assert sessions == ["owner-123"]
    assert calls == []


def test_webhook_burst_is_coalesced_into_one_follow_up_sync(monkeypatch) -> None:
    import threading

    started, release = threading.Event(), threading.Event()
    calls, _, _ = _fake_sync_environment(monkeypatch, started=started, release=release)

    integrations._sync_webhook_item("item-2")
    assert started.wait(5)
    for _ in range(10):
        integrations._sync_webhook_item("item-2")
    integrations._sync_webhook_item("item-2", full_history=True)
    release.set()
    _wait_until_idle("item-2")

    assert calls == [("owner-123", "item-2", False), ("owner-123", "item-2", True)]


def test_webhook_for_unknown_item_does_not_sync(monkeypatch) -> None:
    calls, sessions, _ = _fake_sync_environment(monkeypatch, owner_id=None)

    integrations._sync_webhook_item("item-unknown")
    _wait_until_idle("item-unknown")

    assert calls == [] and sessions == []


def _wait_until_idle(item_id: str) -> None:
    import time

    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        with integrations._webhook_lock:
            if item_id not in integrations._webhook_items:
                return
        time.sleep(0.01)
    raise AssertionError("webhook sync did not finish")
