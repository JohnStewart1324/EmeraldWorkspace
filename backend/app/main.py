from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from app.application.import_watcher import import_folder_watcher
from app.core.authentication import get_current_user, validate_auth_configuration
from app.core.config import get_settings
from app.infrastructure.database import init_database
from app.interfaces.api.routes import (
    accounts,
    data_export,
    health,
    import_routes,
    integrations,
    market_data,
    portfolio,
)
from app.interfaces.api.routes import settings as settings_routes

app_settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    validate_auth_configuration(app_settings)
    init_database()
    if app_settings.auth_mode == "local":
        import_folder_watcher.start()
    try:
        yield
    finally:
        import_folder_watcher.stop()


app = FastAPI(title=app_settings.app_name, lifespan=lifespan)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        request_id = request.headers.get("X-Request-ID") or uuid4().hex
        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        response.headers["Cross-Origin-Resource-Policy"] = "same-site"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
            response.headers["Pragma"] = "no-cache"
        return response


app.add_middleware(SecurityHeadersMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=app_settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router)
for api_router in (
    accounts.router,
    data_export.router,
    portfolio.router,
    integrations.router,
    import_routes.router,
    market_data.router,
    settings_routes.router,
):
    app.include_router(api_router, prefix="/api", dependencies=[Depends(get_current_user)])
