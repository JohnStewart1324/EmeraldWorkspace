from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.application.integration_service import (
    FidelityConnectionMissing,
    FidelityProviderNotConfigured,
)
from app.core.authentication import CurrentUser, get_current_user
from app.interfaces.api.dependencies import get_db_session, get_fidelity_integration_service
from app.interfaces.schemas import (
    AuthorizationResponse,
    LinkTokenRequest,
    LinkTokenResponse,
    PublicTokenExchangeRequest,
    SyncSummaryResponse,
)

router = APIRouter(prefix="/integrations/fidelity", tags=["integrations"])


@router.post("/link-token", response_model=LinkTokenResponse)
def create_link_token(
    request: LinkTokenRequest,
    session: Session = Depends(get_db_session),
    user: CurrentUser = Depends(get_current_user),
) -> LinkTokenResponse:
    service = get_fidelity_integration_service(session)
    try:
        token = service.create_link_token(user.owner_id)
    except FidelityProviderNotConfigured as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    return LinkTokenResponse.from_domain(token)


@router.post("/exchange-public-token", response_model=AuthorizationResponse)
def exchange_public_token(
    request: PublicTokenExchangeRequest,
    session: Session = Depends(get_db_session),
) -> AuthorizationResponse:
    service = get_fidelity_integration_service(session)
    try:
        result = service.authorize(request.public_token)
    except FidelityProviderNotConfigured as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return AuthorizationResponse.from_domain(result)


@router.post("/sync", response_model=SyncSummaryResponse)
def sync_fidelity(
    session: Session = Depends(get_db_session),
) -> SyncSummaryResponse:
    service = get_fidelity_integration_service(session)
    try:
        summary = service.sync_latest_connection()
    except FidelityProviderNotConfigured as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except FidelityConnectionMissing as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return SyncSummaryResponse.from_domain(summary)
