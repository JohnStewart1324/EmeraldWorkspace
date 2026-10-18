from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import get_settings
from app.interfaces.api.routes import accounts, health, import_routes, integrations, market_data, portfolio
from app.interfaces.api.routes import settings as settings_routes

app_settings = get_settings()

app = FastAPI(title=app_settings.app_name)

app.add_middleware(
    CORSMiddleware,
    allow_origins=app_settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router)
app.include_router(accounts.router, prefix="/api")
app.include_router(portfolio.router, prefix="/api")
app.include_router(integrations.router, prefix="/api")
app.include_router(import_routes.router, prefix="/api")
app.include_router(market_data.router, prefix="/api")
app.include_router(settings_routes.router, prefix="/api")
