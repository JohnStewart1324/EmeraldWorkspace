import json
import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.application.integration_service import (
    FidelityAccountLimitExceeded,
    FidelityConnectionMissing,
    FidelityProviderNotConfigured,
)
from app.application.consent_service import (
    GRANTED,
    PLAID_CONSENT_VERSION,
    PLAID_DATA_SHARING,
    REVOKED,
    record_consent,
)
from app.core.authentication import CurrentUser, get_current_user
from app.core.config import Settings, get_settings
from app.infrastructure.database import engine, SessionLocal
from app.infrastructure.fidelity.plaid_provider import (
    PlaidFidelityAccessProvider,
    PlaidProviderError,
)
from app.infrastructure.models import AccountModel, IntegrationConnectionModel, PlaidSyncJobModel
from app.interfaces.api.dependencies import get_db_session, get_fidelity_integration_service
from app.core.plan_limits import PlanLimitReached, effective_plan, limits_for
from app.infrastructure.plan_usage import (
    account_count,
    account_limit_message,
    apply_account_limit,
    stored_plan,
)
from app.interfaces.api.routes.billing import (
    ensure_promotional_subscription,
    has_paid_access,
    plaid_account_limit,
)
from app.interfaces.schemas import (
    AuthorizationResponse,
    ConsentRequiredConnectionResponse,
    LinkTokenRequest,
    LinkTokenResponse,
    PublicTokenExchangeRequest,
    SyncSummaryResponse,
    UpdateLinkTokenRequest,
)

router = APIRouter(prefix="/integrations/fidelity", tags=["integrations"])
webhook_router = APIRouter(prefix="/integrations/fidelity", tags=["integrations-webhook"])
_plaid_sync_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="plaid-sync")


# A sync job that has been queued or running this long belongs to a worker
# that no longer exists (for example after a deployment restarted the API).
_STALE_SYNC_JOB_AFTER = timedelta(minutes=10)

# Plaid sends webhooks in bursts (one per product and account). Coalesce them
# per Item: one sync runs at a time and at most one follow-up is queued.
_webhook_lock = threading.Lock()
_webhook_items: dict[str, dict[str, bool]] = {}


def _owner_for_plaid_item(item_id: str) -> str | None:
    """Resolve which user owns a Plaid Item.

    Webhooks carry no user JWT. This single read of the connection's owner is
    the only unscoped query; everything that follows runs in that owner's
    user-scoped session so new rows are stored under the correct owner.
    """
    with Session(bind=engine, autoflush=False) as session:
        return session.scalar(
            select(IntegrationConnectionModel.owner_id)
            .where(
                IntegrationConnectionModel.provider == "fidelity_access",
                IntegrationConnectionModel.external_item_id == item_id,
                IntegrationConnectionModel.status == "active",
            )
            .limit(1)
        )


def _sync_webhook_item(item_id: str, full_history: bool = False) -> None:
    """Queue an owner-scoped sync for a Plaid Item announced by a webhook."""
    with _webhook_lock:
        state = _webhook_items.get(item_id)
        if state is not None:
            state["rerun"] = True
            state["full_history"] = state["full_history"] or full_history
            return
        _webhook_items[item_id] = {"rerun": False, "full_history": full_history}
    _plaid_sync_executor.submit(_run_webhook_sync, item_id).add_done_callback(_log_plaid_sync_future)


def _run_webhook_sync(item_id: str) -> None:
    logger = logging.getLogger("emerald.plaid")
    while True:
        with _webhook_lock:
            state = _webhook_items[item_id]
            full_history = state["full_history"]
            state["rerun"] = False
            state["full_history"] = False
        try:
            owner_id = _owner_for_plaid_item(item_id)
            if owner_id is None:
                logger.warning("plaid_webhook_unknown_item")
            else:
                session = SessionLocal(owner_id)
                try:
                    plan_id = stored_plan(session, owner_id)
                    plaid_limit = limits_for(plan_id).plaid_accounts
                    if plaid_limit <= 0:
                        # Plaid data is a Plus and Pro feature; a lapsed plan stops syncing.
                        logger.warning("plaid_webhook_sync_skipped_unpaid_plan")
                        summary = None
                    else:
                        apply_account_limit(session, plan_id)
                        summary = get_fidelity_integration_service(
                            session
                        ).sync_connection_by_item_id(
                            item_id, full_history=full_history, max_accounts=plaid_limit
                        )
                finally:
                    session.close()
                if summary is not None:
                    logger.warning(
                        "plaid_webhook_sync_completed holdings=%s transactions=%s full_history=%s",
                        summary.holdings,
                        summary.transactions,
                        full_history,
                    )
        except Exception:
            logger.exception("plaid_webhook_sync_failed")
        with _webhook_lock:
            if not _webhook_items[item_id]["rerun"]:
                del _webhook_items[item_id]
                return


def _sync_fidelity_background(
    job_id: str,
    owner_id: str,
    max_accounts: int | None,
    full_history: bool,
    plan_id: str | None = None,
) -> None:
    """Run long Plaid imports outside the API Gateway request window."""
    logger = logging.getLogger("emerald.plaid")
    session = None
    try:
        session = SessionLocal(owner_id)
        if plan_id is not None:
            apply_account_limit(session, plan_id)
        job = session.get(PlaidSyncJobModel, UUID(job_id))
        if job is None:
            logger.error("plaid_background_sync_job_missing job_id=%s", job_id)
            return
        job.status = "running"
        job.started_at = datetime.now(UTC)
        session.commit()
        integration_service = get_fidelity_integration_service(session)
        summary = integration_service.sync_all_connections(
            max_accounts=max_accounts,
            full_history=full_history,
        )
        job.status = "completed"
        job.accounts = summary.accounts
        job.securities = summary.securities
        job.holdings = summary.holdings
        job.transactions = summary.transactions
        job.warning = summary.warning
        job.consent_required_connections = [
            {
                "connection_id": connection.id,
                "institution_name": connection.institution_name,
                "account_masks": list(connection.account_masks),
            }
            for connection in summary.consent_required_connections
        ]
        job.completed_at = datetime.now(UTC)
        session.commit()
        logger.warning(
            "plaid_background_sync_completed accounts=%s holdings=%s transactions=%s warning=%s consent=%s",
            summary.accounts,
            summary.holdings,
            summary.transactions,
            summary.warning or "none",
            len(summary.consent_required_connections),
        )
    except Exception as exc:
        if session is not None:
            session.rollback()
            job = session.get(PlaidSyncJobModel, UUID(job_id))
            if job is not None:
                job.status = "failed"
                job.error = (
                    str(exc)
                    if isinstance(exc, (PlaidProviderError, PlanLimitReached, FidelityAccountLimitExceeded))
                    else "Brokerage data import failed. Please retry the sync."
                )
                job.completed_at = datetime.now(UTC)
                session.commit()
        logger.exception("plaid_background_sync_failed")
    finally:
        if session is not None:
            session.close()


def _log_plaid_sync_future(future) -> None:
    # Exceptions raised before the worker enters its function body otherwise
    # remain attached only to the Future and never reach application logs.
    error = future.exception()
    if error is not None:
        logging.getLogger("emerald.plaid").error(
            "plaid_background_sync_future_failed: %s",
            error,
            exc_info=(type(error), error, error.__traceback__),
        )


@webhook_router.post("/webhook", include_in_schema=False)
async def plaid_webhook(
    request: Request,
    background_tasks: BackgroundTasks,
    settings: Settings = Depends(get_settings),
) -> dict[str, bool]:
    body = await request.body()
    token = request.headers.get("Plaid-Verification")
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing webhook signature.",
        )
    try:
        PlaidFidelityAccessProvider(settings).verify_webhook(body, token)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Plaid webhook.",
        ) from exc
    # The Plaid-Verification JWT authenticates the body hash.  It is not the
    # webhook payload: item_id, webhook_type, and webhook_code live in the
    # signed JSON body.  Reading those fields from the JWT acknowledges a
    # valid callback without ever scheduling its data sync.
    try:
        payload = json.loads(body)
    except (TypeError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid Plaid webhook body.",
        ) from exc
    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid Plaid webhook body.",
        )
    item_id = str(payload.get("item_id") or "")
    webhook_type = str(payload.get("webhook_type") or "")
    webhook_code = str(payload.get("webhook_code") or "")
    data_ready = (webhook_type, webhook_code) in {
        ("TRANSACTIONS", "SYNC_UPDATES_AVAILABLE"),
        ("HOLDINGS", "DEFAULT_UPDATE"),
        ("INVESTMENTS_TRANSACTIONS", "DEFAULT_UPDATE"),
        ("INVESTMENTS_TRANSACTIONS", "HISTORICAL_UPDATE"),
    }
    if item_id and data_ready:
        background_tasks.add_task(
            _sync_webhook_item,
            item_id,
            webhook_type == "INVESTMENTS_TRANSACTIONS" and webhook_code == "HISTORICAL_UPDATE",
        )
    return {"received": True}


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
    plan_id = effective_plan(record)
    total_limit = limits_for(plan_id).total_accounts
    if total_limit is not None and account_count(session) >= total_limit:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=account_limit_message(plan_id, total_limit),
            headers={"X-Emerald-Premium": "required"},
        )
    return limit


@router.post("/link-token", response_model=LinkTokenResponse)
def create_link_token(
    request: LinkTokenRequest,
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> LinkTokenResponse:
    require_plaid_account_capacity(session, user, settings)
    service = get_fidelity_integration_service(session)
    try:
        token = service.create_link_token(user.owner_id)
    except (FidelityProviderNotConfigured, PlaidProviderError) as exc:
        raise HTTPException(
            status_code=(
                status.HTTP_409_CONFLICT
                if isinstance(exc, FidelityProviderNotConfigured)
                else status.HTTP_502_BAD_GATEWAY
            ),
            detail=str(exc),
        ) from exc
    return LinkTokenResponse.from_domain(token)


@router.post("/exchange-public-token", response_model=AuthorizationResponse)
def exchange_public_token(
    request: PublicTokenExchangeRequest,
    http_request: Request,
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> AuthorizationResponse:
    require_paid_plaid_access(session, user, settings)
    service = get_fidelity_integration_service(session)
    try:
        result = service.authorize(request.public_token, request.institution_name)
    except (FidelityProviderNotConfigured, PlaidProviderError) as exc:
        raise HTTPException(
            status_code=(
                status.HTTP_409_CONFLICT
                if isinstance(exc, FidelityProviderNotConfigured)
                else status.HTTP_502_BAD_GATEWAY
            ),
            detail=str(exc),
        ) from exc
    # The user completed Plaid Link's consent screen to reach this point.
    record_consent(
        session,
        owner_id=user.owner_id,
        consent_type=PLAID_DATA_SHARING,
        version=PLAID_CONSENT_VERSION,
        action=GRANTED,
        source="plaid_link",
        institution_name=result.institution_name,
        connection_ref=str(result.connection_id),
        user_agent=http_request.headers.get("user-agent"),
    )
    return AuthorizationResponse.from_domain(result)


@router.post("/update-link-token", response_model=LinkTokenResponse)
def create_update_link_token(
    request: UpdateLinkTokenRequest,
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
) -> LinkTokenResponse:
    service = get_fidelity_integration_service(session)
    try:
        token = service.create_update_link_token(str(request.connection_id), user.owner_id)
    except (FidelityConnectionMissing, FidelityProviderNotConfigured, PlaidProviderError) as exc:
        raise HTTPException(
            status_code=(
                status.HTTP_404_NOT_FOUND
                if isinstance(exc, FidelityConnectionMissing)
                else status.HTTP_409_CONFLICT
                if isinstance(exc, FidelityProviderNotConfigured)
                else status.HTTP_502_BAD_GATEWAY
            ),
            detail=str(exc),
        ) from exc
    return LinkTokenResponse.from_domain(token)


@router.post("/sync", response_model=SyncSummaryResponse)
def sync_fidelity(
    refresh: bool = False,
    full_history: bool = False,
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> SyncSummaryResponse:
    record = ensure_promotional_subscription(session, user, settings)
    if not has_paid_access(record):
        require_paid_plaid_access(session, user, settings)
    limit = plaid_account_limit(record)
    # Jobs whose worker vanished (e.g. an API restart mid-sync) would otherwise
    # be reported as "already running" forever and block every later refresh.
    stale_before = datetime.now(UTC) - _STALE_SYNC_JOB_AFTER
    for abandoned in session.scalars(
        select(PlaidSyncJobModel).where(
            PlaidSyncJobModel.status.in_(("queued", "running")),
            PlaidSyncJobModel.created_at < stale_before,
        )
    ):
        abandoned.status = "failed"
        abandoned.error = "The previous sync was interrupted. A new sync has started."
        abandoned.completed_at = datetime.now(UTC)
    session.commit()
    active_job = session.scalar(
        select(PlaidSyncJobModel)
        .where(
            PlaidSyncJobModel.status.in_(("queued", "running")),
        )
        .order_by(PlaidSyncJobModel.created_at.desc())
        .limit(1)
    )
    if active_job is not None:
        return SyncSummaryResponse(
            accounts=active_job.accounts,
            securities=active_job.securities,
            holdings=active_job.holdings,
            transactions=active_job.transactions,
            warning="A brokerage import is already running.",
            refresh_requested=active_job.refresh_requested,
            job_id=active_job.id,
            status=active_job.status,
        )
    # ``refresh`` is accepted for client compatibility. It no longer calls
    # Plaid's paid on-demand refresh endpoints: a refresh reads the newest data
    # Plaid already holds, which its update webhooks also deliver automatically.
    job = PlaidSyncJobModel(
        owner_id=user.owner_id,
        refresh_requested=refresh,
        full_history=full_history,
    )
    session.add(job)
    session.commit()
    future = _plaid_sync_executor.submit(
            _sync_fidelity_background,
            str(job.id),
            user.owner_id,
            limit,
            full_history,
            effective_plan(record),
    )
    future.add_done_callback(_log_plaid_sync_future)
    logging.getLogger("emerald.plaid").warning(
        "plaid_background_sync_queued refresh=%s full_history=%s", refresh, full_history
    )
    return SyncSummaryResponse(
        accounts=0,
        securities=0,
        holdings=0,
        transactions=0,
        warning="Sync started.",
        refresh_requested=False,
        job_id=job.id,
        status="queued",
    )


@router.get("/sync-status/{job_id}", response_model=SyncSummaryResponse)
def get_sync_status(
    job_id: UUID,
    session: Session = Depends(get_db_session, scope="function"),
) -> SyncSummaryResponse:
    job = session.get(PlaidSyncJobModel, job_id)
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sync job not found.")
    consent_required = [
        ConsentRequiredConnectionResponse(
            connection_id=str(connection.get("connection_id") or ""),
            institution_name=str(connection.get("institution_name") or "Linked institution"),
            account_masks=[str(mask) for mask in connection.get("account_masks", [])],
        )
        for connection in (job.consent_required_connections or [])
    ]
    return SyncSummaryResponse(
        accounts=job.accounts,
        securities=job.securities,
        holdings=job.holdings,
        transactions=job.transactions,
        warning=job.error or job.warning,
        refresh_requested=job.refresh_requested,
        job_id=job.id,
        status=job.status,
        consent_required_connections=consent_required,
    )


@router.post("/reset")
def reset_fidelity(
    session: Session = Depends(get_db_session, scope="function"),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    require_paid_plaid_access(session, user, settings)
    service = get_fidelity_integration_service(session)
    try:
        service.reset_latest_connection()
        record_consent(
            session,
            owner_id=user.owner_id,
            consent_type=PLAID_DATA_SHARING,
            version=PLAID_CONSENT_VERSION,
            action=REVOKED,
            source="plaid_disconnect",
        )
    except (FidelityProviderNotConfigured, PlaidProviderError) as exc:
        raise HTTPException(
            status_code=(
                status.HTTP_409_CONFLICT
                if isinstance(exc, FidelityProviderNotConfigured)
                else status.HTTP_502_BAD_GATEWAY
            ),
            detail=str(exc),
        ) from exc
    except FidelityConnectionMissing as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"status": "reset"}
