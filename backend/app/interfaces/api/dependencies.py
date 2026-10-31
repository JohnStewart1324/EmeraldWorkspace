from collections.abc import Generator

from fastapi import Depends
from sqlalchemy.orm import Session

from app.application.integration_service import FidelityIntegrationService
from app.core.authentication import CurrentUser, get_current_user
from app.core.config import Settings, get_settings
from app.core.security import TokenCipher
from app.infrastructure.database import get_session
from app.infrastructure.fidelity.plaid_provider import PlaidFidelityAccessProvider
from app.infrastructure.repositories import SQLAlchemyIntegrationRepository


def get_db_session(user: CurrentUser = Depends(get_current_user)) -> Generator[Session, None, None]:
    yield from get_session(user.owner_id)


def get_app_settings() -> Settings:
    return get_settings()


def get_fidelity_integration_service(session: Session) -> FidelityIntegrationService:
    settings = get_settings()
    provider = PlaidFidelityAccessProvider(settings)
    repository = SQLAlchemyIntegrationRepository(session)
    cipher = TokenCipher(settings.resolved_app_secret_key)
    return FidelityIntegrationService(provider=provider, repository=repository, cipher=cipher)
