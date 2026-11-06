from datetime import UTC, date, datetime
from decimal import Decimal
import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.application.daily_gain_service import DailyGainService
from app.application.merchant_category_rules import EXPENSE_CATEGORIES, merchant_fingerprint
from app.application.portfolio_ai_service import (
    EMERALD_AI_DISCLOSURE,
    PortfolioAIUnavailable,
    generate_portfolio_analysis,
    generate_portfolio_chat,
)
from app.application.portfolio_dashboard_service import PortfolioDashboardService
from app.application.portfolio_service import PortfolioQueryService
from app.core.authentication import CurrentUser, get_current_user
from app.core.config import Settings, get_settings
from app.core.security import TokenCipher
from app.infrastructure.database import is_database_reachable
from app.infrastructure.email import send_portfolio_report_email
from app.infrastructure.email.html_sanitizer import sanitize_email_html
from app.infrastructure.fidelity.plaid_provider import PlaidFidelityAccessProvider
from app.infrastructure.models import IntegrationConnectionModel
from app.infrastructure.storage import build_object_storage
from app.infrastructure.models import (
    InvestmentTransactionModel,
    MerchantCategoryRuleModel,
    PortfolioAIUsageModel,
)
from app.infrastructure.repositories import (
    SQLAlchemyAccountRepository,
    SQLAlchemyPortfolioReadRepository,
)
from app.interfaces.api.dependencies import get_db_session
from app.interfaces.api.routes.billing import ensure_promotional_subscription, has_paid_access
from app.interfaces.schemas import (
    AccountResponse,
    ActivityMonthResponse,
    CheckingStatementResponse,
    HoldingResponse,
    PortfolioAIAnalysisRequest,
    PortfolioAIAnalysisResponse,
    PortfolioAIChatRequest,
    PortfolioAIChatResponse,
    PortfolioDashboardBatchResponse,
    PortfolioDashboardResponse,
    PortfolioReportEmailRequest,
    PortfolioReportEmailResponse,
    TransactionCategoryUpdateRequest,
    TransactionCategoryUpdateResponse,
    TransactionResponse,
)

router = APIRouter(prefix="/portfolio", tags=["portfolio"])
logger = logging.getLogger(__name__)
FREE_CHAT_PROMPTS = 3
PRO_CHAT_PROMPTS_PER_DAY = 100


@router.post("/analysis", response_model=PortfolioAIAnalysisResponse)
def analyze_portfolio(
    request: PortfolioAIAnalysisRequest,
    user: CurrentUser = Depends(get_current_user),
    session: Session = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
) -> PortfolioAIAnalysisResponse:
    scope_key = str(request.account_id) if request.account_id is not None else "all"
    usage = session.scalar(
        select(PortfolioAIUsageModel).where(
            PortfolioAIUsageModel.owner_id == user.owner_id,
            PortfolioAIUsageModel.scope_key == scope_key,
        )
    )
    if usage and usage.free_breakdown_used:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                "Your free portfolio breakdown has been used. "
                "Upgrade to Emerald Premium for more analyses."
            ),
            headers={"X-Emerald-Premium": "required"},
        )

    if not is_database_reachable():
        raise HTTPException(status_code=503, detail="The portfolio database is unavailable.")
    try:
        snapshot = PortfolioQueryService(
            SQLAlchemyPortfolioReadRepository(session)
        ).get_dashboard(account_id=request.account_id)
        analysis = generate_portfolio_analysis(snapshot, settings)
        if usage is None:
            usage = PortfolioAIUsageModel(
                owner_id=user.owner_id,
                scope_key=scope_key,
                free_breakdown_used=True,
            )
            session.add(usage)
        else:
            usage.free_breakdown_used = True
        session.commit()
    except PortfolioAIUnavailable as exc:
        session.rollback()
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(
            status_code=500,
            detail="Portfolio analysis could not be saved.",
        ) from exc
    return PortfolioAIAnalysisResponse(**analysis)


@router.post("/chat", response_model=PortfolioAIChatResponse)
def chat_with_emerald_ai(
    request: PortfolioAIChatRequest,
    user: CurrentUser = Depends(get_current_user),
    session: Session = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
) -> PortfolioAIChatResponse:
    if not is_database_reachable():
        raise HTTPException(status_code=503, detail="The portfolio database is unavailable.")

    try:
        subscription = ensure_promotional_subscription(session, user, settings)
        is_pro = bool(
            subscription
            and subscription.plan_id == "pro"
            and has_paid_access(subscription)
        )
        today = datetime.now(UTC).date()
        usage = session.scalar(
            select(PortfolioAIUsageModel)
            .where(
                PortfolioAIUsageModel.owner_id == user.owner_id,
                PortfolioAIUsageModel.scope_key == "chat",
            )
            .with_for_update()
        )
        used = usage.free_chat_prompts_used if usage else 0
        used_today = (
            usage.chat_prompts_used_today
            if usage and usage.chat_prompt_date == today
            else 0
        )
        if is_pro and used_today >= PRO_CHAT_PROMPTS_PER_DAY:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=(
                    "The Pro plan allows up to 100 Emerald AI prompts per UTC day. "
                    "Try again tomorrow."
                ),
            )
        if not is_pro and used >= FREE_CHAT_PROMPTS:
            raise HTTPException(
                status_code=status.HTTP_402_PAYMENT_REQUIRED,
                detail="Your 3 free Emerald AI prompts are used. Upgrade to continue chatting.",
                headers={"X-Emerald-Premium": "required"},
            )

        repository = SQLAlchemyPortfolioReadRepository(session)
        ai_account_id = repository.resolve_overview_account_id(request.account_id)
        snapshot = PortfolioQueryService(repository).get_dashboard(account_id=ai_account_id)
        transactions = repository.list_transactions(account_id=ai_account_id, limit=2000)
        response = generate_portfolio_chat(snapshot, request.message, settings, transactions)
        if usage is None:
            usage = PortfolioAIUsageModel(
                owner_id=user.owner_id,
                scope_key="chat",
                free_chat_prompts_used=0 if is_pro else 1,
                chat_prompt_date=today if is_pro else None,
                chat_prompts_used_today=1 if is_pro else 0,
            )
            session.add(usage)
            used = 0 if is_pro else 1
        else:
            if is_pro:
                usage.chat_prompt_date = today
                usage.chat_prompts_used_today = used_today + 1
            else:
                usage.free_chat_prompts_used = used + 1
                used += 1
        session.commit()
    except HTTPException:
        session.rollback()
        raise
    except PortfolioAIUnavailable as exc:
        session.rollback()
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(status_code=500, detail="Emerald AI chat could not be saved.") from exc

    return PortfolioAIChatResponse(
        reply=response["reply"],
        visuals=response.get("visuals", []),
        disclaimer=EMERALD_AI_DISCLOSURE,
        free_chat_prompts_used=used,
        free_chat_prompts_remaining=max(0, FREE_CHAT_PROMPTS - used),
        chat_prompts_used_today=used_today + 1 if is_pro else 0,
        chat_prompts_remaining_today=(
            max(0, PRO_CHAT_PROMPTS_PER_DAY - (used_today + 1)) if is_pro else None
        ),
        chat_daily_limit=PRO_CHAT_PROMPTS_PER_DAY if is_pro else None,
    )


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
    # Accounts without holdings snapshots—such as linked checking accounts—
    # must still appear in the workspace account list.
    return SQLAlchemyAccountRepository(session).list_accounts()


def _list_accounts(session: Session) -> list[AccountResponse]:
    return [AccountResponse.from_domain(account) for account in _list_account_models(session)]


@router.get("/dashboard/batch", response_model=PortfolioDashboardBatchResponse)
def get_dashboard_batch(
    session: Session = Depends(get_db_session),
) -> PortfolioDashboardBatchResponse:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The local database is unavailable.",
        )

    try:
        repository = SQLAlchemyPortfolioReadRepository(session)
        account_models = _list_account_models(session)
        accounts = [AccountResponse.from_domain(account) for account in account_models]
        data_source = _resolve_data_source(session, None, accounts)
        snapshots, daily_summaries = PortfolioDashboardService(repository).build_batch(
            account_models
        )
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


@router.delete("/accounts/{account_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(
    account_id: UUID,
    session: Session = Depends(get_db_session),
    _user: CurrentUser = Depends(get_current_user),
) -> None:
    deleted = SQLAlchemyAccountRepository(session).delete_account(account_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")


@router.delete("/data", status_code=status.HTTP_204_NO_CONTENT)
def delete_owner_data(
    session: Session = Depends(get_db_session),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> None:
    """Delete portfolio, import, AI-usage, and local connection data for the owner.

    Stripe subscription identifiers are retained for billing, accounting, and
    dispute handling. The Cognito profile is deleted by the client only after
    this endpoint succeeds.
    """
    connections = list(
        session.scalars(
            select(IntegrationConnectionModel).where(
                IntegrationConnectionModel.provider == "fidelity_access",
                IntegrationConnectionModel.status == "active",
            )
        ).all()
    )
    try:
        provider = PlaidFidelityAccessProvider(settings)
        cipher = TokenCipher(settings.resolved_app_secret_key)
        for connection in connections:
            try:
                provider.remove_item(cipher.decrypt(connection.encrypted_access_token))
            except Exception:
                # Local deletion still proceeds so credentials are not retained
                # solely because a provider revoke call is temporarily down.
                logger.warning("Unable to revoke Plaid item during account deletion", exc_info=True)
        storage_keys = SQLAlchemyAccountRepository(session).delete_owner_data()
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Account data could not be deleted.",
        ) from exc

    storage = build_object_storage(settings, user.owner_id)
    for key in storage_keys:
        try:
            storage.delete(key)
        except Exception:
            # The database rows are already gone; keep the deletion request
            # successful and record cleanup for operator follow-up.
            logger.warning("Unable to remove import object after account deletion", exc_info=True)


@router.get("/dashboard", response_model=PortfolioDashboardResponse)
def get_dashboard(
    account_id: UUID | None = Query(default=None),
    session: Session = Depends(get_db_session),
) -> PortfolioDashboardResponse:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The local database is unavailable.",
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
            detail="The local database is unavailable.",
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
            detail="The local database is unavailable.",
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


@router.post(
    "/transactions/{transaction_id}/category",
    response_model=TransactionCategoryUpdateResponse,
)
def update_transaction_category(
    transaction_id: UUID,
    payload: TransactionCategoryUpdateRequest,
    session: Session = Depends(get_db_session),
) -> TransactionCategoryUpdateResponse:
    """Apply a user-selected category to matching merchants in one checking account."""
    if payload.category not in EXPENSE_CATEGORIES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Choose a valid spending category.",
        )
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The portfolio database is unavailable.",
        )

    try:
        transaction = session.scalar(
            select(InvestmentTransactionModel).where(
                InvestmentTransactionModel.id == transaction_id
            )
        )
        if transaction is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found."
            )
        if Decimal(transaction.amount) >= 0:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Only spending transactions can be recategorized.",
            )

        merchant_key = merchant_fingerprint(transaction.description)
        if not merchant_key:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="This transaction does not have a usable merchant name.",
            )

        rule = session.scalar(
            select(MerchantCategoryRuleModel)
            .where(
                MerchantCategoryRuleModel.account_id == transaction.account_id,
                MerchantCategoryRuleModel.merchant_key == merchant_key,
            )
            .with_for_update()
        )
        if rule is None:
            rule = MerchantCategoryRuleModel(
                account_id=transaction.account_id,
                merchant_key=merchant_key,
                category=payload.category,
            )
            session.add(rule)
        else:
            rule.category = payload.category

        matches = [
            item
            for item in session.scalars(
                select(InvestmentTransactionModel).where(
                    InvestmentTransactionModel.account_id == transaction.account_id,
                    InvestmentTransactionModel.amount < 0,
                )
            ).all()
            if merchant_fingerprint(item.description) == merchant_key
        ]
        for item in matches:
            item.category = payload.category
        session.commit()
    except HTTPException:
        session.rollback()
        raise
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="The transaction category could not be updated.",
        ) from exc

    return TransactionCategoryUpdateResponse(
        merchant=merchant_key,
        category=payload.category,
        updated_transactions=len(matches),
    )


@router.get("/activity-months", response_model=list[ActivityMonthResponse])
def list_activity_months(
    account_id: UUID | None = Query(default=None),
    session: Session = Depends(get_db_session),
) -> list[ActivityMonthResponse]:
    if not is_database_reachable():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The local database is unavailable.",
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
            detail="The local database is unavailable.",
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


@router.post("/report/email", response_model=PortfolioReportEmailResponse)
def email_portfolio_report(
    payload: PortfolioReportEmailRequest,
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> PortfolioReportEmailResponse:
    if user.local or not user.email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Sign in with an account email to send the portfolio report.",
        )
    subject = payload.subject.strip()
    if not subject:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="A subject is required.")
    try:
        message_id = send_portfolio_report_email(
            region=settings.aws_region,
            to_address=user.email,
            subject=subject,
            html_body=sanitize_email_html(payload.html_body),
            text_body=payload.text_body,
            from_address=settings.report_email_from,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    return PortfolioReportEmailResponse(delivered_to=user.email, message_id=message_id)
