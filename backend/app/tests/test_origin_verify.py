import pytest
from fastapi.testclient import TestClient

import app.main as main


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(main, "_origin_verify_token", "gateway-secret")
    # No lifespan: the module-level token set above stays in effect.
    return TestClient(main.app, raise_server_exceptions=False)


def test_requests_without_the_gateway_header_are_refused(client) -> None:
    response = client.get("/api/accounts")
    assert response.status_code == 403
    assert response.headers["X-Content-Type-Options"] == "nosniff"


def test_wrong_header_is_refused(client) -> None:
    assert client.get("/api/accounts", headers={"x-origin-verify": "guess"}).status_code == 403


def test_gateway_header_passes_through_to_normal_authentication(client) -> None:
    # Passes the origin check and reaches the API's normal handling.
    response = client.get("/api/accounts", headers={"x-origin-verify": "gateway-secret"})
    assert response.status_code != 403


@pytest.mark.parametrize("path", ["/health"])
def test_health_check_is_exempt(client, path) -> None:
    assert client.get(path).status_code == 200


def test_signed_webhooks_are_exempt_and_still_require_signatures(client) -> None:
    assert client.post("/api/integrations/fidelity/webhook", json={}).status_code == 401


def test_check_is_off_when_no_secret_is_configured(monkeypatch) -> None:
    monkeypatch.setattr(main, "_origin_verify_token", "")
    response = TestClient(main.app, raise_server_exceptions=False).get("/api/accounts")
    assert response.status_code != 403
