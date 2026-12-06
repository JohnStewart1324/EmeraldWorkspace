import hmac
import logging
import re
import time
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.application.import_watcher import import_folder_watcher
from app.application.market_data_refresher import MarketDataRefresher
from app.core.authentication import get_current_user, validate_auth_configuration
from app.core.config import get_settings
from app.infrastructure.database import DATABASE_URL, engine, init_database
from app.interfaces.api.routes import (
    accounts,
    admin,
    billing,
    data_export,
    consents,
    email_preferences,
    fire,
    onboarding,
    goals,
    health,
    import_routes,
    integrations,
    market_data,
    portfolio,
    privacy,
)
from app.interfaces.api.routes import settings as settings_routes

app_settings = get_settings()
logger = logging.getLogger("emerald.security")


# Paths reachable without the gateway: load-balancer health checks and the
# provider webhooks, which authenticate every request by signature.
_ORIGIN_CHECK_EXEMPT_PATHS = frozenset({
    "/health",
    "/api/billing/webhook",
    "/api/integrations/fidelity/webhook",
})
_origin_verify_token: str = ""


@asynccontextmanager
async def lifespan(_: FastAPI):
    global _origin_verify_token
    validate_auth_configuration(app_settings)
    # Fail closed: a configured but unreadable secret stops startup rather
    # than silently serving traffic that bypassed the gateway.
    _origin_verify_token = app_settings.resolved_origin_verify_token
    init_database()
    if app_settings.auth_mode == "local":
        import_folder_watcher.start()
    # Keep stored security prices current so page loads never wait on the
    # market-data provider (hosted Postgres only; see market_data_refresher).
    market_refresher = None
    if app_settings.app_env == "production" and DATABASE_URL.startswith("postgresql"):
        market_refresher = MarketDataRefresher(engine)
        market_refresher.start()
    try:
        yield
    finally:
        import_folder_watcher.stop()
        if market_refresher is not None:
            market_refresher.stop()


# Interactive API docs publish the full route and schema map. Keep them for
# local development only; the hosted origin is also reachable outside the
# API gateway.
_docs_enabled = app_settings.app_env not in {"production", "staging"}
app = FastAPI(
    title=app_settings.app_name,
    lifespan=lifespan,
    docs_url="/docs" if _docs_enabled else None,
    redoc_url="/redoc" if _docs_enabled else None,
    openapi_url="/openapi.json" if _docs_enabled else None,
)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        started = time.perf_counter()
        supplied_request_id = request.headers.get("X-Request-ID", "")
        request_id = (
            supplied_request_id
            if re.fullmatch(r"[A-Za-z0-9._-]{1,128}", supplied_request_id)
            else uuid4().hex
        )
        try:
            response = await call_next(request)
        except Exception:
            logger.exception(
                "request_failed",
                extra={
                    "request_id": request_id,
                    "method": request.method,
                    "path": request.url.path,
                    "duration_ms": round((time.perf_counter() - started) * 1000, 2),
                },
            )
            raise
        response.headers["X-Request-ID"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        response.headers["Cross-Origin-Resource-Policy"] = "same-site"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
            response.headers["Pragma"] = "no-cache"
        # Keep the access record deliberately free of query strings, tokens, and
        # financial payloads. Request IDs let operators correlate this line with
        # platform logs without copying sensitive request data into logs.
        logger.info(
            "request_complete",
            extra={
                "request_id": request_id,
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
                "duration_ms": round((time.perf_counter() - started) * 1000, 2),
            },
        )
        return response


class OriginVerifyMiddleware(BaseHTTPMiddleware):
    """Reject requests that reached the API origin without the API gateway.

    The gateway enforces Cognito JWTs and rate limits, then adds a shared
    secret header. The origin's own hostnames are also publicly resolvable, so
    without this check a client could skip the gateway's controls.
    """

    async def dispatch(self, request: Request, call_next) -> Response:
        token = _origin_verify_token
        if (
            token
            and request.method != "OPTIONS"
            and request.url.path not in _ORIGIN_CHECK_EXEMPT_PATHS
            and not hmac.compare_digest(request.headers.get("x-origin-verify", ""), token)
        ):
            return JSONResponse({"detail": "Use the Emerald API endpoint."}, status_code=403)
        return await call_next(request)


class RejectNulCharactersMiddleware:
    """Refuse JSON bodies containing NUL characters before they reach the database.

    PostgreSQL cannot store NUL in text, so such a value would otherwise fail
    inside the database with a server error. No legitimate field needs one.
    Uploaded files (multipart) are parsed separately and are not affected.
    """

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http" or scope["method"] not in {"POST", "PUT", "PATCH"}:
            await self.app(scope, receive, send)
            return
        headers = dict(scope.get("headers") or [])
        if b"application/json" not in headers.get(b"content-type", b""):
            await self.app(scope, receive, send)
            return
        chunks: list[bytes] = []
        more = True
        while more:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunks.append(message.get("body", b""))
            more = message.get("more_body", False)
        body = b"".join(chunks)
        if b"\x00" in body or b"\\u0000" in body.lower():
            response = JSONResponse({"detail": "Text fields can't contain hidden NUL characters."}, status_code=400)
            await response(scope, receive, send)
            return
        replayed = False

        async def replay():
            nonlocal replayed
            if not replayed:
                replayed = True
                return {"type": "http.request", "body": body, "more_body": False}
            return await receive()

        await self.app(scope, replay, send)


app.add_middleware(RejectNulCharactersMiddleware)
app.add_middleware(email_preferences.PlanLimitEmailMiddleware)
app.add_middleware(OriginVerifyMiddleware)
app.add_middleware(SecurityHeadersMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=app_settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["authorization", "content-type", "x-request-id"],
)

app.include_router(health.router)
app.include_router(admin.analytics_router, prefix="/api")
app.include_router(billing.webhook_router, prefix="/api")
app.include_router(integrations.webhook_router, prefix="/api")
app.include_router(email_preferences.public_router, prefix="/api")
for api_router in (
    accounts.router,
    data_export.router,
    consents.router,
    fire.router,
    onboarding.router,
    goals.router,
    portfolio.router,
    integrations.router,
    import_routes.router,
    market_data.router,
    settings_routes.router,
    billing.router,
    admin.router,
    privacy.router,
):
    app.include_router(api_router, prefix="/api", dependencies=[Depends(get_current_user)])
app.include_router(admin.activity_router, prefix="/api", dependencies=[Depends(get_current_user)])
