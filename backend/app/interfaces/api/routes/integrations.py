from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.application.integration_service import (
    FidelityAccountLimitExceeded,
    FidelityConnectionMissing,
    FidelityProviderNotConfigured,
)
from app.core.authentication import CurrentUser, get_current_user
from app.core.config import Settings, get_settings
from app.infrastructure.models import AccountModel
from app.interfaces.api.dependencies import get_db_session, get_fidelity_integration_service
from app.interfaces.api.routes.billing import (
    ensure_promotional_subscription,
    has_paid_access,
    plaid_account_limit,
)
from app.interfaces.schemas import (
    AuthorizationResponse,
    LinkTokenRequest,
    LinkTokenResponse,
    PublicTokenExchangeRequest,
    SyncSummaryResponse,
)

router = APIRouter(prefix="/integrations/fidelity", tags=["integrations"])


def require_paid_plaid_access(session: Session, user: CurrentUser, settings: Settings) -> None:
    record = ensure_promotional_subscription(session, user, settings)
    if not has_paid_access(record):
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail="Plaid account linking is available on Plus and Pro plans. Upgrade to continue.",
        )


def require_plaid_account_capacity(session: Session, user: CurrentUser, settings: Settings) -> int:
    record = ensure_promotional_subscription(session, user, settings)
    limit = plaid_account_limit(record)
    if limit is None:
        require_paid_plaid_access(session, user, settings)
        raise AssertionError("Paid Plaid access should have a configured account limit.")
    existing_ids = {
        account_id
        for account_id in session.scalars(
            select(AccountModel.provider_account_id).where(
                AccountModel.provider == "fidelity_access",
                AccountModel.provider_account_id.is_not(None),
            )
        )
        if account_id
    }
    if len(existing_ids) >= limit:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                f"Your {record.plan_id.title()} plan allows up to {limit} Plaid accounts. "
                "Upgrade to add more."
            ),
        )
    return limit


@router.post("/link-token", response_model=LinkTokenResponse)
def create_link_token(
    request: LinkTokenRequest,
    session: Session = Depends(get_db_session),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> LinkTokenResponse:
    require_plaid_account_capacity(session, user, settings)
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
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> AuthorizationResponse:
    require_paid_plaid_access(session, user, settings)
    service = get_fidelity_integration_service(session)
    try:
        result = service.authorize(request.public_token, request.institution_name)
    except FidelityProviderNotConfigured as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return AuthorizationResponse.from_domain(result)


@router.post("/sync", response_model=SyncSummaryResponse)
def sync_fidelity(
    session: Session = Depends(get_db_session),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> SyncSummaryResponse:
    record = ensure_promotional_subscription(session, user, settings)
    if not has_paid_access(record):
        require_paid_plaid_access(session, user, settings)
    limit = plaid_account_limit(record)
    service = get_fidelity_integration_service(session)
    try:
        summary = service.sync_latest_connection(max_accounts=limit)
    except FidelityProviderNotConfigured as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except FidelityConnectionMissing as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except FidelityAccountLimitExceeded as exc:
        raise HTTPException(status_code=status.HTTP_402_PAYMENT_REQUIRED, detail=str(exc)) from exc
    return SyncSummaryResponse.from_domain(summary)


@router.post("/reset")
def reset_fidelity(
    session: Session = Depends(get_db_session),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    require_paid_plaid_access(session, user, settings)
    service = get_fidelity_integration_service(session)
    try:
        service.reset_latest_connection()
    except FidelityProviderNotConfigured as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except FidelityConnectionMissing as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"status": "reset"}
