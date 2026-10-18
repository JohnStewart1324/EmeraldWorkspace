from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.application.portfolio_dashboard_service import PortfolioDashboardService
from app.application.portfolio_service import PortfolioQueryService
from app.application.daily_gain_service import DailyGainService
from app.infrastructure.database import is_database_reachable
from app.infrastructure.repositories import (
    SQLAlchemyAccountRepository,
    SQLAlchemyPortfolioReadRepository,
)
from app.interfaces.api.dependencies import get_db_session
from app.interfaces.schemas import (
    AccountResponse,
    ActivityMonthResponse,
    CheckingStatementResponse,
    HoldingResponse,
    PortfolioDashboardBatchResponse,
    PortfolioDashboardResponse,
    TransactionResponse,
)

router = APIRouter(prefix="/portfolio", tags=["portfolio"])


def _resolve_data_source(session: Session, snapshot, accounts: list | None = None) -> str:
    db_accounts = (
        accounts
        if accounts is not None
        else SQLAlchemyAccountRepository(session).list_accounts()
    )
    import_providers = {"fidelity_csv", "chase_csv", "chase_pdf", "chase_import"}
    if any(account.provider in import_providers for account in db_accounts):
        return "import"
    return "database"


def _list_account_models(session: Session) -> list:
    try:
        return SQLAlchemyAccountRepository(session).list_accounts_in_latest_snapshot()
    except SQLAlchemyError:
        return []


def _list_accounts(session: Session) -> list[AccountResponse]:
    return [AccountResponse.from_domain(account) for account in _list_account_models(session)]


@router.get("/dashboard/batch", response_model=PortfolioDashboardBatchResponse)
def get_dashboard_batch(
    session: Session = Depends(get_db_session),
) -> PortfolioDashboardBatchResponse:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PostgreSQL is required before portfolio data can be displayed.",
        )

    try:
        repository = SQLAlchemyPortfolioReadRepository(session)
        account_models = _list_account_models(session)
        accounts = [AccountResponse.from_domain(account) for account in account_models]
        data_source = _resolve_data_source(session, None, accounts)
        snapshots, daily_summaries = PortfolioDashboardService(repository).build_batch(account_models)
        dashboards = {
            key: PortfolioDashboardResponse.from_domain(
                snapshot,
                data_source=data_source,
                accounts=accounts,
                daily_gain_summary=daily_summaries[key],
            )
            for key, snapshot in snapshots.items()
        }
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Portfolio data could not be loaded from the database.",
        ) from exc

    return PortfolioDashboardBatchResponse(
        data_source=data_source,
        accounts=accounts,
        dashboards=dashboards,
    )


@router.get("/dashboard", response_model=PortfolioDashboardResponse)
def get_dashboard(
    account_id: UUID | None = Query(default=None),
    session: Session = Depends(get_db_session),
) -> PortfolioDashboardResponse:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PostgreSQL is required before portfolio data can be displayed.",
        )

    data_source = "database"
    accounts: list[AccountResponse] = []
    daily_gain_summary = None
    try:
        repository = SQLAlchemyPortfolioReadRepository(session)
        snapshot = PortfolioQueryService(repository).get_dashboard(account_id=account_id)
        accounts = _list_accounts(session)
        data_source = _resolve_data_source(session, snapshot, accounts)
        investment_holdings = repository.list_holdings(account_id=None)
        scoped_account_id = account_id if account_id is not None else None
        daily_gain_summary = DailyGainService().summarize(
            investment_holdings,
            account_id=scoped_account_id,
        )
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Portfolio data could not be loaded from the database.",
        ) from exc
    return PortfolioDashboardResponse.from_domain(
        snapshot,
        data_source=data_source,
        accounts=accounts,
        daily_gain_summary=daily_gain_summary,
    )


@router.get("/holdings", response_model=list[HoldingResponse])
def list_holdings(
    account_id: UUID | None = Query(default=None),
    session: Session = Depends(get_db_session),
) -> list[HoldingResponse]:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PostgreSQL is required before holdings can be displayed.",
        )

    try:
        holdings = SQLAlchemyPortfolioReadRepository(session).list_holdings(account_id=account_id)
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Holdings could not be loaded from the database.",
        ) from exc
    return [HoldingResponse.from_domain(holding) for holding in holdings]


@router.get("/transactions", response_model=list[TransactionResponse])
def list_transactions(
    account_id: UUID | None = Query(default=None),
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    limit: int = Query(default=5000, ge=1, le=10000),
    session: Session = Depends(get_db_session),
) -> list[TransactionResponse]:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PostgreSQL is required before transactions can be displayed.",
        )

    try:
        transactions = SQLAlchemyPortfolioReadRepository(session).list_transactions(
            account_id=account_id,
            start_date=start_date,
            end_date=end_date,
            limit=limit,
        )
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Transactions could not be loaded from the database.",
        ) from exc
    return [TransactionResponse.from_domain(transaction) for transaction in transactions]


@router.get("/activity-months", response_model=list[ActivityMonthResponse])
def list_activity_months(
    account_id: UUID | None = Query(default=None),
    session: Session = Depends(get_db_session),
) -> list[ActivityMonthResponse]:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PostgreSQL is required before activity months can be displayed.",
        )

    try:
        months = SQLAlchemyPortfolioReadRepository(session).list_activity_months(
            account_id=account_id
        )
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Activity months could not be loaded from the database.",
        ) from exc
    return [ActivityMonthResponse.from_domain(month) for month in months]


@router.get("/checking-statements", response_model=list[CheckingStatementResponse])
def list_checking_statements(
    account_id: UUID | None = Query(default=None),
    session: Session = Depends(get_db_session),
) -> list[CheckingStatementResponse]:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PostgreSQL is required before checking statements can be displayed.",
        )

    try:
        statements = SQLAlchemyPortfolioReadRepository(session).list_checking_statements(
            account_id=account_id
        )
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Checking statements could not be loaded from the database.",
        ) from exc
    return [CheckingStatementResponse.from_domain(statement) for statement in statements]
