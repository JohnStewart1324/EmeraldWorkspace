from datetime import UTC, date, datetime
from decimal import Decimal
import logging
import re
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.application.daily_gain_service import DailyGainService
from app.application.merchant_category_rules import merchant_fingerprint
from app.application.portfolio_ai_service import (
    EMERALD_AI_DISCLOSURE,
    PortfolioAIUnavailable,
    generate_portfolio_analysis,
    generate_portfolio_chat,
)
from app.application.portfolio_dashboard_service import PortfolioDashboardService
from app.application.portfolio_service import PortfolioQueryService
from app.core.authentication import CurrentUser, get_current_user
from app.core.time import eastern_date
from app.core.config import Settings, get_settings
from app.core.rate_limit import report_email_limiter
from app.core.security import TokenCipher
from app.infrastructure.database import is_database_reachable
from app.infrastructure.email import send_portfolio_report_email
from app.infrastructure.email.html_sanitizer import sanitize_email_html
from app.infrastructure.fidelity.plaid_provider import PlaidFidelityAccessProvider, PlaidProviderError
from app.infrastructure.models import IntegrationConnectionModel
from app.infrastructure.storage import build_object_storage
from app.infrastructure.models import (
    AccountModel,
    InvestmentTransactionModel,
    MerchantCategoryRuleModel,
    PortfolioAIUsageModel,
    RecurringPaymentPreferenceModel,
)
from app.infrastructure.repositories import (
    SQLAlchemyAccountRepository,
    SQLAlchemyPortfolioReadRepository,
)
from app.interfaces.api.dependencies import get_db_session
from app.core.plan_limits import FREE_CHAT_PROMPTS, limits_for, plan_name
from app.infrastructure.plan_usage import AI_ANALYSES, add_usage, usage_count
from app.interfaces.api.routes.billing import (
    current_plan,
    effective_plan,
    ensure_promotional_subscription,
    require_plan,
)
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
    RecurringPaymentResponse,
    RecurringPaymentPreferenceResponse,
    RecurringPaymentPreferenceUpdateRequest,
    RecurringPaymentsResponse,
    TransactionCategoryUpdateRequest,
    TransactionCategoryUpdateResponse,
    TransactionResponse,
)

router = APIRouter(prefix="/portfolio", tags=["portfolio"])
logger = logging.getLogger(__name__)
# Paid plans get a daily Emerald AI allowance; Basic gets FREE_CHAT_PROMPTS in total.
CHAT_PROMPTS_PER_DAY = {
    plan: limits_for(plan).chat_prompts_per_day
    for plan in ("plus", "pro")
}
PRO_CHAT_PROMPTS_PER_DAY = CHAT_PROMPTS_PER_DAY["pro"]
CREDIT_CARD_PAYMENT_PATTERN = re.compile(
    r"\b(credit[ _-]?card[ _-]?payment|card[ _-]?payment|cc[ _-]?payment|"
    r"visa[ _-]?payment|mastercard[ _-]?payment|amex[ _-]?payment|"
    r"discover[ _-]?payment|automatic[ _-]?payment.*thank|autopay.*thank|"
    r"payment.*thank[ _-]?you|thank[ _-]?you.*payment|"
    r"loan[ _-]?payments[ _-]?credit[ _-]?card[ _-]?payment)\b",
    re.IGNORECASE,
)


@router.post("/analysis", response_model=PortfolioAIAnalysisResponse)
def analyze_portfolio(
    request: PortfolioAIAnalysisRequest,
    user: CurrentUser = Depends(get_current_user),
    session: Session = Depends(get_db_session, scope="function"),
    settings: Settings = Depends(get_settings),
) -> PortfolioAIAnalysisResponse:
    scope_key = str(request.account_id) if request.account_id is not None else "all"
    plan = current_plan(session, user, settings)
    monthly_limit = limits_for(plan).ai_analyses_per_month
    usage = None
    if monthly_limit is not None:
        # Plus and Pro: a monthly allowance shared by every account.
        if usage_count(session, user.owner_id, AI_ANALYSES) >= monthly_limit:
            raise HTTPException(
                status_code=(
                    status.HTTP_429_TOO_MANY_REQUESTS if plan == "pro"
                    else status.HTTP_402_PAYMENT_REQUIRED
                ),
                detail=(
                    f"Your {plan_name(plan)} plan includes {monthly_limit} AI portfolio analyses "
                    "per month. "
                    + ("Your allowance resets next month." if plan == "pro"
                       else "Upgrade to Pro for 30 a month, or wait until next month.")
                ),
                headers={} if plan == "pro" else {"X-Emerald-Premium": "required"},
            )
    else:
        # Basic: one free breakdown for each account.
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
                    "Your free portfolio breakdown for this account has been used. "
                    "Upgrade to Plus or Pro for monthly AI portfolio analyses."
                ),
                headers={"X-Emerald-Premium": "required"},
            )

    if not is_database_reachable():
        raise HTTPException(status_code=503, detail="The portfolio database is unavailable.")
    try:
        snapshot = PortfolioQueryService(
            SQLAlchemyPortfolioReadRepository(session)
        ).get_dashboard(account_id=request.account_id)
        transactions = SQLAlchemyPortfolioReadRepository(session).list_transactions(
            account_id=request.account_id,
            limit=10000,
        )
        analysis = generate_portfolio_analysis(
            snapshot,
            settings,
            request.budget,
            transactions,
        )
        if monthly_limit is not None:
            add_usage(session, user.owner_id, AI_ANALYSES)
        elif usage is None:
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
    session: Session = Depends(get_db_session, scope="function"),
    settings: Settings = Depends(get_settings),
) -> PortfolioAIChatResponse:
    if not is_database_reachable():
        raise HTTPException(status_code=503, detail="The portfolio database is unavailable.")

    try:
        subscription = ensure_promotional_subscription(session, user, settings)
        plan = effective_plan(subscription)
        daily_limit = CHAT_PROMPTS_PER_DAY.get(plan)
        is_paid = daily_limit is not None
        today = eastern_date()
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
        if is_paid and used_today >= daily_limit:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=(
                    f"The {plan.title()} plan includes {daily_limit} Emerald AI prompts per day. "
                    "Try again tomorrow."
                ),
            )
        if not is_paid and used >= FREE_CHAT_PROMPTS:
            raise HTTPException(
                status_code=status.HTTP_402_PAYMENT_REQUIRED,
                detail="Your 3 free Emerald AI prompts are used. Upgrade to continue chatting.",
                headers={"X-Emerald-Premium": "required"},
            )

        repository = SQLAlchemyPortfolioReadRepository(session)
        ai_account_id = repository.resolve_overview_account_id(request.account_id)
        snapshot = PortfolioQueryService(repository).get_dashboard(account_id=ai_account_id)
        transactions = repository.list_transactions(account_id=ai_account_id, limit=10000)
        response = generate_portfolio_chat(
            snapshot, request.message, settings, transactions, request.budget, plan_id=plan
        )
        if usage is None:
            usage = PortfolioAIUsageModel(
                owner_id=user.owner_id,
                scope_key="chat",
                free_chat_prompts_used=0 if is_paid else 1,
                chat_prompt_date=today if is_paid else None,
                chat_prompts_used_today=1 if is_paid else 0,
            )
            session.add(usage)
            used = 0 if is_paid else 1
        else:
            if is_paid:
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
        chat_prompts_used_today=used_today + 1 if is_paid else 0,
        chat_prompts_remaining_today=(
            max(0, daily_limit - (used_today + 1)) if is_paid else None
        ),
        chat_daily_limit=daily_limit,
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
    session: Session = Depends(get_db_session, scope="function"),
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
    session: Session = Depends(get_db_session, scope="function"),
    _user: CurrentUser = Depends(get_current_user),
) -> None:
    deleted = SQLAlchemyAccountRepository(session).delete_account(account_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")


@router.delete("/data", status_code=status.HTTP_204_NO_CONTENT)
def delete_owner_data(
    session: Session = Depends(get_db_session, scope="function"),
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
    session: Session = Depends(get_db_session, scope="function"),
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
        investment_holdings = repository.list_holdings(account_id=account_id)
        scoped_account_id = account_id if account_id is not None else None
        previous_values = repository.previous_holding_values(
            investment_holdings,
            exclude_same_day=True,
        )
        daily_gain_summary = DailyGainService().summarize(
            investment_holdings,
            account_id=scoped_account_id,
            previous_values=previous_values,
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
    session: Session = Depends(get_db_session, scope="function"),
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
    session: Session = Depends(get_db_session, scope="function"),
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


def _plaid_money(value: object, default_currency: str) -> dict[str, object] | None:
    if not isinstance(value, dict) or value.get("amount") is None:
        return None
    return {
        "amount": float(value["amount"]),
        "currency": str(value.get("iso_currency_code") or default_currency),
    }


def _is_credit_card_payment_stream(stream: dict) -> bool:
    category_data = stream.get("personal_finance_category")
    category = " ".join(
        str(category_data.get(key) or "")
        for key in ("primary", "detailed")
    ) if isinstance(category_data, dict) else ""
    signal = " ".join(str(stream.get(key) or "") for key in ("merchant_name", "description"))
    return bool(CREDIT_CARD_PAYMENT_PATTERN.search(f"{signal} {category}"))


@router.get("/recurring-payments", response_model=RecurringPaymentsResponse)
def list_recurring_payments(
    account_id: UUID = Query(...),
    session: Session = Depends(get_db_session, scope="function"),
    settings: Settings = Depends(get_settings),
) -> RecurringPaymentsResponse:
    """Read Plaid's recurring outflow streams for the selected linked account."""
    account = session.get(AccountModel, account_id)
    if account is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    if account.provider != "fidelity_access" or not account.provider_account_id:
        return RecurringPaymentsResponse(source="transaction_history", payments=[])
    if account.connection_id is None:
        return RecurringPaymentsResponse(source="transaction_history", payments=[])

    connection = session.get(IntegrationConnectionModel, account.connection_id)
    if connection is None or connection.status != "active":
        return RecurringPaymentsResponse(source="transaction_history", payments=[])

    try:
        provider = PlaidFidelityAccessProvider(settings)
        cipher = TokenCipher(settings.resolved_app_secret_key)
        streams = provider.get_recurring_outflow_streams(
            cipher.decrypt(connection.encrypted_access_token),
            [account.provider_account_id],
        )
    except (httpx.HTTPError, PlaidProviderError):
        logger.warning("Plaid recurring payment retrieval failed", exc_info=True)
        return RecurringPaymentsResponse(source="transaction_history", payments=[])

    payments: list[RecurringPaymentResponse] = []
    for stream in streams:
        if _is_credit_card_payment_stream(stream):
            continue
        first_charged = stream.get("first_date")
        last_charged = stream.get("last_date")
        average_amount = _plaid_money(stream.get("average_amount"), account.currency)
        if not first_charged or not last_charged or average_amount is None:
            continue
        category_data = stream.get("personal_finance_category")
        category = (
            str(category_data.get("detailed") or category_data.get("primary"))
            if isinstance(category_data, dict)
            else None
        )
        payments.append(RecurringPaymentResponse(
            id=str(stream.get("stream_id") or f"{account.id}:{last_charged}"),
            merchant=str(stream.get("merchant_name") or stream.get("description") or "Recurring payment"),
            description=str(stream.get("description") or stream.get("merchant_name") or "Recurring payment"),
            category=category,
            frequency=str(stream.get("frequency") or "UNKNOWN"),
            average_amount=average_amount,
            latest_amount=_plaid_money(stream.get("last_amount"), account.currency),
            first_charged=first_charged,
            last_charged=last_charged,
            next_payment_date=stream.get("predicted_next_date"),
            occurrences=len(stream.get("transaction_ids") or []),
            active=bool(stream.get("is_active")),
            status=str(stream.get("status") or "UNKNOWN"),
        ))
    return RecurringPaymentsResponse(source="plaid", payments=payments)


@router.get("/recurring-payment-preferences", response_model=list[RecurringPaymentPreferenceResponse])
def list_recurring_payment_preferences(
    account_id: UUID = Query(...),
    session: Session = Depends(get_db_session, scope="function"),
) -> list[RecurringPaymentPreferenceResponse]:
    account = session.get(AccountModel, account_id)
    if account is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    rows = session.scalars(
        select(RecurringPaymentPreferenceModel)
        .where(RecurringPaymentPreferenceModel.account_id == account_id)
        .order_by(RecurringPaymentPreferenceModel.stream_key)
    ).all()
    return [
        RecurringPaymentPreferenceResponse(stream_key=row.stream_key, category=row.category)
        for row in rows
    ]


@router.put("/recurring-payment-preferences", response_model=RecurringPaymentPreferenceResponse)
def save_recurring_payment_preference(
    payload: RecurringPaymentPreferenceUpdateRequest,
    session: Session = Depends(get_db_session, scope="function"),
) -> RecurringPaymentPreferenceResponse:
    account = session.get(AccountModel, payload.account_id)
    if account is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    try:
        preference = session.scalar(
            select(RecurringPaymentPreferenceModel)
            .where(
                RecurringPaymentPreferenceModel.account_id == payload.account_id,
                RecurringPaymentPreferenceModel.stream_key == payload.stream_key,
            )
            .with_for_update()
        )
        if preference is None:
            preference = RecurringPaymentPreferenceModel(
                account_id=payload.account_id,
                stream_key=payload.stream_key,
                category=payload.category,
            )
            session.add(preference)
        else:
            preference.category = payload.category
        session.commit()
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="The recurring payment classification could not be saved.",
        ) from exc
    return RecurringPaymentPreferenceResponse(
        stream_key=preference.stream_key,
        category=preference.category,
    )


@router.post(
    "/transactions/{transaction_id}/category",
    response_model=TransactionCategoryUpdateResponse,
)
def update_transaction_category(
    transaction_id: UUID,
    payload: TransactionCategoryUpdateRequest,
    session: Session = Depends(get_db_session, scope="function"),
    _user: CurrentUser = Depends(get_current_user),
) -> TransactionCategoryUpdateResponse:
    """Apply a user-selected category to matching merchants across the owner's accounts."""
    category = payload.category.strip()
    if (
        not category
        or len(category) > 80
        or any(ord(character) < 32 or ord(character) == 127 for character in category)
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Choose a non-empty category without control characters.",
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
        if transaction.owner_id != _user.owner_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found.")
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

        account_ids = session.scalars(
            select(AccountModel.id).where(AccountModel.owner_id == _user.owner_id)
        ).all()
        rules = session.scalars(
            select(MerchantCategoryRuleModel)
            .where(
                MerchantCategoryRuleModel.owner_id == _user.owner_id,
                MerchantCategoryRuleModel.merchant_key == merchant_key,
            )
            .with_for_update()
        ).all()
        rules_by_account = {rule.account_id: rule for rule in rules}
        for account_id in account_ids:
            rule = rules_by_account.get(account_id)
            if rule is None:
                session.add(MerchantCategoryRuleModel(
                    owner_id=_user.owner_id,
                    account_id=account_id,
                    merchant_key=merchant_key,
                    category=category,
                ))
            else:
                rule.category = category
        matches = [
            item
            for item in session.scalars(
                select(InvestmentTransactionModel).where(
                    InvestmentTransactionModel.owner_id == _user.owner_id,
                    InvestmentTransactionModel.amount < 0,
                )
            ).all()
            if merchant_fingerprint(item.description) == merchant_key
        ]
        for item in matches:
            item.category = category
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
        category=category,
        updated_transactions=len(matches),
    )


@router.get("/activity-months", response_model=list[ActivityMonthResponse])
def list_activity_months(
    account_id: UUID | None = Query(default=None),
    session: Session = Depends(get_db_session, scope="function"),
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
    session: Session = Depends(get_db_session, scope="function"),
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
    session: Session = Depends(get_db_session, scope="function"),
    settings: Settings = Depends(get_settings),
) -> PortfolioReportEmailResponse:
    if user.local or not user.email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Sign in with an account email to send the portfolio report.",
        )
    require_plan(
        session, user, settings, {"plus", "pro"},
        "Emailed portfolio reports are included with Plus and Pro. Upgrade to send reports.",
    )
    # Control characters (line breaks, tabs) have no place in a subject line.
    subject = " ".join("".join(ch if ch.isprintable() else " " for ch in payload.subject).split())
    if not subject:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="A subject is required.")
    report_email_limiter.enforce(user.owner_id, "report email")
    try:
        message_id = send_portfolio_report_email(
            region=settings.aws_region,
            to_address=user.email,
            subject=subject,
            html_body=sanitize_email_html(payload.html_body),
            text_body=payload.text_body,
            from_address=settings.report_email_from,
            resend_api_key=settings.resolved_resend_api_key,
            reply_to=settings.support_email,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    return PortfolioReportEmailResponse(delivered_to=user.email, message_id=message_id)
