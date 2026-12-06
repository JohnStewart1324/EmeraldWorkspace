from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID as PyUUID
from uuid import uuid4

from sqlalchemy import (
    Index,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.authentication import LOCAL_OWNER_ID
from app.infrastructure.database import Base


def utc_now() -> datetime:
    return datetime.now(UTC)


class UserOwned:
    owner_id: Mapped[str] = mapped_column(
        String(128), nullable=False, default=LOCAL_OWNER_ID, index=True
    )


class PortfolioAIUsageModel(UserOwned, Base):
    __tablename__ = "portfolio_ai_usage"

    owner_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    scope_key: Mapped[str] = mapped_column(String(128), primary_key=True)
    free_breakdown_used: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    free_chat_prompts_used: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    chat_prompt_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    chat_prompts_used_today: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class PlanUsageModel(UserOwned, Base):
    """How much of a monthly plan allowance a user has used (statement imports, AI analyses)."""

    __tablename__ = "plan_usage"

    owner_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    usage_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    # Calendar month in US Eastern time, e.g. "2026-11".
    period: Mapped[str] = mapped_column(String(7), primary_key=True)
    count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class MarketDailyCloseModel(Base):
    """A security's closing price for one trading day (public data, shared by all users)."""

    __tablename__ = "market_daily_closes"

    symbol: Mapped[str] = mapped_column(String(32), primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    close: Mapped[Decimal] = mapped_column(Numeric(20, 6), nullable=False)


class MarketHistoryCoverageModel(Base):
    """The date range of closes already stored for a symbol, so it is not fetched again."""

    __tablename__ = "market_history_coverage"

    symbol: Mapped[str] = mapped_column(String(32), primary_key=True)
    first_day: Mapped[date] = mapped_column(Date, nullable=False)
    last_day: Mapped[date] = mapped_column(Date, nullable=False)
    refreshed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class MarketQuoteModel(Base):
    """The latest known price of a security, renewed on a schedule during market hours."""

    __tablename__ = "market_quotes"

    symbol: Mapped[str] = mapped_column(String(32), primary_key=True)
    # Mutual funds are priced once a day (NAV), so they are quoted separately.
    daily_only: Mapped[bool] = mapped_column(Boolean, primary_key=True)
    current_price: Mapped[Decimal] = mapped_column(Numeric(20, 6), nullable=False)
    session: Mapped[date] = mapped_column(Date, nullable=False)
    prior_close: Mapped[Decimal] = mapped_column(Numeric(20, 6), nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)


class UserLoginModel(Base):
    """When each signed-in user last opened Emerald (one row per user)."""

    __tablename__ = "user_logins"

    owner_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    first_login_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    last_login_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)
    login_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class AnalyticsEventModel(Base):
    """Privacy-safe first-party product analytics; no financial data or IPs."""

    __tablename__ = "analytics_events"

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    event_name: Mapped[str] = mapped_column(String(80), index=True)
    path: Mapped[str] = mapped_column(String(512), index=True)
    session_id: Mapped[str] = mapped_column(String(128), index=True)
    ip_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    # Where the visit came from: a ?ref= tag or the referring site's name (never a full URL).
    source: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)


class PrivacyRequestModel(UserOwned, Base):
    """Authenticated privacy requests and appeals for compliance follow-up.

    Owner-scoped like other user data, so requests are saved and listed through
    the signed-in user's session.
    """

    __tablename__ = "privacy_requests"

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    requester_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    request_type: Mapped[str] = mapped_column(String(32), index=True)
    details: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(32), default="received", index=True)
    appeal_of_id: Mapped[PyUUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class SavingsGoalModel(UserOwned, Base):
    """A user's savings goal. Keyed by owner and the client-generated goal id,
    so ids can never collide with or address another user's goals."""

    __tablename__ = "savings_goals"

    owner_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    goal_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    target: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    target_month: Mapped[str | None] = mapped_column(String(7), nullable=True)
    monthly_plan: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    # Dated deposits/withdrawals: [{id, date, amount, note?, kind?}].
    contributions: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    created_on: Mapped[date] = mapped_column(Date, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class FireAssumptionsModel(UserOwned, Base):
    """A user's FIRE planner assumptions: one row per user, shared by all accounts."""

    __tablename__ = "fire_assumptions"

    owner_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    # {age, assets, savings, spending, income, returnRate, inflation, withdrawal, horizon}
    assumptions: Mapped[dict] = mapped_column(JSON, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class OnboardingResponseModel(UserOwned, Base):
    """A user's answers to the welcome questions: one row per user.

    ``answers`` maps a question id to a list of option ids (see routes/onboarding.py).
    ``status`` is "completed" or "skipped".
    """

    __tablename__ = "onboarding_responses"

    owner_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    answers: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now, nullable=False
    )


class UpgradeReminderModel(UserOwned, Base):
    """When a user was last emailed about reaching a plan limit, and whether they opted out.

    One row per user; see app/application/upgrade_reminders.py.
    """

    __tablename__ = "upgrade_reminders"

    owner_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    last_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    opted_out: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now, nullable=False
    )


class ConsentRecordModel(UserOwned, Base):
    """Append-only log of a user's consent decisions (terms, privacy, Plaid data sharing).

    Rows are never updated: a withdrawal is a new ``revoked`` row, so the full
    history of what was agreed, which version, and when stays reviewable.
    """

    __tablename__ = "consent_records"

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    owner_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    consent_type: Mapped[str] = mapped_column(String(40), nullable=False)
    version: Mapped[str] = mapped_column(String(40), nullable=False)
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    source: Mapped[str] = mapped_column(String(40), nullable=False)
    institution_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    connection_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(256), nullable=True)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)


class RecurringPaymentPreferenceModel(UserOwned, Base):
    """A user's explicit Bills/Subscriptions choice for one recurring stream."""

    __tablename__ = "recurring_payment_preferences"
    __table_args__ = (
        UniqueConstraint(
            "owner_id", "account_id", "stream_key", name="uq_recurring_payment_preference"
        ),
    )

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    account_id: Mapped[PyUUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("accounts.id", ondelete="CASCADE"), index=True
    )
    stream_key: Mapped[str] = mapped_column(String(255), nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class SubscriptionModel(UserOwned, Base):
    """The local entitlement record synchronized from Stripe webhooks."""

    __tablename__ = "subscriptions"

    owner_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    stripe_customer_id: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True)
    stripe_subscription_id: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True)
    plan_id: Mapped[str] = mapped_column(String(32), default="basic")
    status: Mapped[str] = mapped_column(String(32), default="inactive")
    interval: Mapped[str | None] = mapped_column(String(16), nullable=True)
    current_period_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancel_at_period_end: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    payment_failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class IntegrationConnectionModel(UserOwned, Base):
    __tablename__ = "integration_connections"

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    provider: Mapped[str] = mapped_column(String(64), index=True)
    institution_name: Mapped[str] = mapped_column(String(160))
    external_item_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    encrypted_access_token: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(32), default="active")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    transactions_cursor: Mapped[str | None] = mapped_column(Text, nullable=True)

    accounts: Mapped[list["AccountModel"]] = relationship(back_populates="connection")


class PlaidSyncJobModel(UserOwned, Base):
    """Durable status for an asynchronous Plaid import."""

    __tablename__ = "plaid_sync_jobs"

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    status: Mapped[str] = mapped_column(String(24), default="queued", index=True)
    refresh_requested: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    full_history: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    accounts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    securities: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    holdings: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    transactions: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    warning: Mapped[str | None] = mapped_column(Text, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    consent_required_connections: Mapped[list | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AccountModel(UserOwned, Base):
    __tablename__ = "accounts"
    __table_args__ = (
        UniqueConstraint(
            "owner_id",
            "provider",
            "provider_account_id",
            name="uq_accounts_provider_account",
        ),
    )

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    connection_id: Mapped[PyUUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("integration_connections.id", ondelete="SET NULL"),
        nullable=True,
    )
    provider: Mapped[str] = mapped_column(String(64), index=True)
    provider_account_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    name: Mapped[str] = mapped_column(String(160))
    mask: Mapped[str | None] = mapped_column(String(12), nullable=True)
    account_type: Mapped[str] = mapped_column(String(80))
    institution_name: Mapped[str] = mapped_column(String(160))
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    balance_current: Mapped[Decimal] = mapped_column(Numeric(18, 4), default=Decimal("0"))
    credit_limit: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    liability_details: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    connection: Mapped[IntegrationConnectionModel | None] = relationship(back_populates="accounts")
    holdings: Mapped[list["HoldingModel"]] = relationship(back_populates="account")
    transactions: Mapped[list["InvestmentTransactionModel"]] = relationship(
        back_populates="account"
    )
    checking_statements: Mapped[list["CheckingStatementModel"]] = relationship(
        back_populates="account"
    )


class SecurityModel(UserOwned, Base):
    __tablename__ = "securities"
    __table_args__ = (
        UniqueConstraint(
            "owner_id",
            "provider",
            "provider_security_id",
            name="uq_securities_provider_security",
        ),
    )

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    provider: Mapped[str] = mapped_column(String(64))
    provider_security_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    symbol: Mapped[str] = mapped_column(String(32), index=True)
    name: Mapped[str] = mapped_column(String(240))
    security_type: Mapped[str] = mapped_column(String(80))
    cusip: Mapped[str | None] = mapped_column(String(32), nullable=True)
    isin: Mapped[str | None] = mapped_column(String(32), nullable=True)
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    holdings: Mapped[list["HoldingModel"]] = relationship(back_populates="security")
    transactions: Mapped[list["InvestmentTransactionModel"]] = relationship(
        back_populates="security"
    )


class HoldingModel(UserOwned, Base):
    __tablename__ = "holdings"
    __table_args__ = (
        UniqueConstraint(
            "owner_id",
            "account_id",
            "security_id",
            "as_of",
            name="uq_holdings_snapshot",
        ),
    )

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    account_id: Mapped[PyUUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("accounts.id", ondelete="CASCADE"), index=True
    )
    security_id: Mapped[PyUUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("securities.id", ondelete="CASCADE")
    )
    quantity: Mapped[Numeric] = mapped_column(Numeric(28, 8))
    cost_basis: Mapped[Numeric] = mapped_column(Numeric(18, 4))
    market_value: Mapped[Numeric] = mapped_column(Numeric(18, 4))
    price: Mapped[Numeric] = mapped_column(Numeric(18, 6))
    daily_gain_loss: Mapped[Numeric | None] = mapped_column(Numeric(18, 4), nullable=True)
    daily_gain_loss_percent: Mapped[Numeric | None] = mapped_column(Numeric(18, 6), nullable=True)
    as_of: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    account: Mapped[AccountModel] = relationship(back_populates="holdings")
    security: Mapped[SecurityModel] = relationship(back_populates="holdings")


class InvestmentTransactionModel(UserOwned, Base):
    __tablename__ = "investment_transactions"
    __table_args__ = (
        UniqueConstraint(
            "owner_id", "provider", "provider_transaction_id", name="uq_transactions_provider_id"
        ),
        Index("ix_investment_transactions_owner_account_date", "owner_id", "account_id", "trade_date"),
    )

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    account_id: Mapped[PyUUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("accounts.id", ondelete="CASCADE")
    )
    security_id: Mapped[PyUUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("securities.id", ondelete="SET NULL"),
        nullable=True,
    )
    provider: Mapped[str] = mapped_column(String(64))
    provider_transaction_id: Mapped[str] = mapped_column(String(180))
    transaction_type: Mapped[str] = mapped_column(String(80))
    category: Mapped[str | None] = mapped_column(String(80), nullable=True)
    trade_date: Mapped[date] = mapped_column(Date, index=True)
    settle_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    quantity: Mapped[Numeric | None] = mapped_column(Numeric(28, 8), nullable=True)
    price: Mapped[Numeric | None] = mapped_column(Numeric(18, 6), nullable=True)
    amount: Mapped[Numeric] = mapped_column(Numeric(18, 4))
    fees: Mapped[Numeric] = mapped_column(Numeric(18, 4), default=0)
    description: Mapped[str] = mapped_column(String(360))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    account: Mapped[AccountModel] = relationship(back_populates="transactions")
    security: Mapped[SecurityModel | None] = relationship(back_populates="transactions")


class MerchantCategoryRuleModel(UserOwned, Base):
    __tablename__ = "merchant_category_rules"
    __table_args__ = (
        UniqueConstraint(
            "owner_id",
            "account_id",
            "merchant_key",
            name="uq_merchant_category_rule",
        ),
    )

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    account_id: Mapped[PyUUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("accounts.id", ondelete="CASCADE"), index=True
    )
    merchant_key: Mapped[str] = mapped_column(String(240))
    category: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class CheckingStatementModel(UserOwned, Base):
    __tablename__ = "checking_statements"
    __table_args__ = (
        UniqueConstraint(
            "owner_id",
            "account_id",
            "source_file_name",
            name="uq_checking_statements_account_file",
        ),
    )

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    account_id: Mapped[PyUUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("accounts.id", ondelete="CASCADE"), index=True
    )
    provider: Mapped[str] = mapped_column(String(64), index=True)
    source_file_name: Mapped[str] = mapped_column(String(240))
    period_start: Mapped[date] = mapped_column(Date, index=True)
    period_end: Mapped[date] = mapped_column(Date, index=True)
    beginning_balance: Mapped[Numeric] = mapped_column(Numeric(18, 4))
    ending_balance: Mapped[Numeric] = mapped_column(Numeric(18, 4))
    transaction_count: Mapped[int] = mapped_column()
    transaction_net: Mapped[Numeric] = mapped_column(Numeric(18, 4))
    minimum_payment: Mapped[Numeric | None] = mapped_column(Numeric(18, 4), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    account: Mapped[AccountModel] = relationship(back_populates="checking_statements")


class ImportFileModel(UserOwned, Base):
    __tablename__ = "import_files"
    __table_args__ = (
        UniqueConstraint("owner_id", "file_path", "content_hash", name="uq_import_files_path_hash"),
    )

    id: Mapped[PyUUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    file_path: Mapped[str] = mapped_column(String(1024))
    storage_key: Mapped[str | None] = mapped_column(String(1024), nullable=True, index=True)
    file_name: Mapped[str] = mapped_column(String(240), index=True)
    content_hash: Mapped[str] = mapped_column(String(64), index=True)
    size_bytes: Mapped[int] = mapped_column(Integer)
    modified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(32), index=True)
    message: Mapped[str | None] = mapped_column(Text, nullable=True)
    kind: Mapped[str | None] = mapped_column(String(64), nullable=True)
    institution_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    accounts: Mapped[int] = mapped_column(Integer, default=0)
    holdings: Mapped[int] = mapped_column(Integer, default=0)
    transactions: Mapped[int] = mapped_column(Integer, default=0)
    discovered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    imported_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
