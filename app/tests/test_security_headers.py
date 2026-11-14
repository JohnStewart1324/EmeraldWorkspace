from fastapi.testclient import TestClient

from app.main import app


def test_security_headers_and_request_id_are_present() -> None:
    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"
    assert response.headers["Permissions-Policy"] == "camera=(), microphone=(), geolocation=()"
    assert response.headers["X-Request-ID"]


def test_api_responses_are_not_cacheable() -> None:
    with TestClient(app) as client:
        response = client.get("/api/health")

    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["Pragma"] == "no-cache"


def test_request_id_is_preserved_for_tracing() -> None:
    with TestClient(app) as client:
        response = client.get("/health", headers={"X-Request-ID": "test-request-123"})

    assert response.headers["X-Request-ID"] == "test-request-123"


def test_security_logging_does_not_include_query_strings(caplog) -> None:
    with TestClient(app) as client:
        with caplog.at_level("INFO", logger="emerald.security"):
            response = client.get("/health?token=should-not-be-logged")

    assert response.status_code == 200
    assert any(record.message == "request_complete" for record in caplog.records)
    assert all("should-not-be-logged" not in record.getMessage() for record in caplog.records)


def test_interactive_api_docs_are_disabled_in_production(monkeypatch) -> None:
    import importlib

    import app.main as main_module
    from app.core import config

    production = config.Settings(app_env="production", auth_mode="oidc",
                                 oidc_issuer="https://identity.example/pool", oidc_audience="web")
    monkeypatch.setattr(config, "get_settings", lambda: production)
    try:
        reloaded = importlib.reload(main_module)
        assert reloaded.app.docs_url is None
        assert reloaded.app.redoc_url is None
        assert reloaded.app.openapi_url is None
    finally:
        monkeypatch.undo()
        importlib.reload(main_module)
