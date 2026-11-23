import asyncio
from collections.abc import AsyncGenerator

from fastapi import Depends
from sqlalchemy.orm import Session

from app.application.integration_service import FidelityIntegrationService
from app.core.authentication import CurrentUser, get_current_user
from app.core.config import Settings, get_settings
from app.core.security import TokenCipher
from app.infrastructure.database import SessionLocal
from app.infrastructure.fidelity.plaid_provider import PlaidFidelityAccessProvider
from app.infrastructure.repositories import SQLAlchemyIntegrationRepository


async def get_db_session(user: CurrentUser = Depends(get_current_user)) -> AsyncGenerator[Session, None]:
    """The request's database session.

    Routes declare it with scope="function", so the session is closed (and its
    connection handed back) as soon as the route returns, before FastAPI turns
    the result into a response. Previously the connection stayed checked out
    until the response was sent, and building the response needs a worker
    thread: under a burst every thread waited for a connection while every
    connection waited for a thread, and requests stalled for the 30-second pool
    timeout. The cleanup is async so it never needs a worker thread either.
    """
    async with _database_slot():
        session = SessionLocal(user.owner_id)
        try:
            yield session
        finally:
            session.close()


# At most this many requests per server process hold a database session at
# once: fewer than the connection pool (5 + 10 overflow) and far fewer than the
# 40 worker threads. Extra requests wait here on the event loop, holding no
# thread, so threads can never all be stuck waiting for connections that only
# finished requests (themselves waiting for a thread) could return.
DATABASE_CONCURRENCY = 10
_slots: dict[int, asyncio.Semaphore] = {}


def _database_slot() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    slot = _slots.get(id(loop))
    if slot is None:
        slot = _slots[id(loop)] = asyncio.Semaphore(DATABASE_CONCURRENCY)
    return slot


def get_app_settings() -> Settings:
    return get_settings()


def get_fidelity_integration_service(session: Session) -> FidelityIntegrationService:
    settings = get_settings()
    provider = PlaidFidelityAccessProvider(settings)
    repository = SQLAlchemyIntegrationRepository(session)
    cipher = TokenCipher(settings.resolved_app_secret_key)
    return FidelityIntegrationService(provider=provider, repository=repository, cipher=cipher)
