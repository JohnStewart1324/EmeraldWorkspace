from datetime import UTC, date, datetime
from uuid import UUID as PyUUID
from uuid import uuid4

from sqlalchemy import Date, DateTime, ForeignKey, Numeric, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.infrastructure.database import Base


def utc_now() -> datetime:
    return datetime.now(UTC)


class IntegrationConnectionModel(Base):
    __tablename__ = "integration_connections"

    id: Mapped[PyUUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid4)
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

    accounts: Mapped[list["AccountModel"]] = relationship(back_populates="connection")


class AccountModel(Base):
    __tablename__ = "accounts"
    __table_args__ = (
        UniqueConstraint(
            "provider",
            "provider_account_id",
            name="uq_accounts_provider_account",
        ),
    )

    id: Mapped[PyUUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    connection_id: Mapped[PyUUID | None] = mapped_column(
        UUID(as_uuid=True),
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


class SecurityModel(Base):
    __tablename__ = "securities"
    __table_args__ = (
        UniqueConstraint(
            "provider",
            "provider_security_id",
            name="uq_securities_provider_security",
        ),
    )

    id: Mapped[PyUUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid4)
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


class HoldingModel(Base):
    __tablename__ = "holdings"
    __table_args__ = (
        UniqueConstraint(
            "account_id",
            "security_id",
            "as_of",
            name="uq_holdings_snapshot",
        ),
    )

    id: Mapped[PyUUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    account_id: Mapped[PyUUID] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"))
    security_id: Mapped[PyUUID] = mapped_column(ForeignKey("securities.id", ondelete="CASCADE"))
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


class InvestmentTransactionModel(Base):
    __tablename__ = "investment_transactions"
    __table_args__ = (
        UniqueConstraint("provider", "provider_transaction_id", name="uq_transactions_provider_id"),
    )

    id: Mapped[PyUUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    account_id: Mapped[PyUUID] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"))
    security_id: Mapped[PyUUID | None] = mapped_column(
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


class CheckingStatementModel(Base):
    __tablename__ = "checking_statements"
    __table_args__ = (
        UniqueConstraint(
            "account_id",
            "source_file_name",
            name="uq_checking_statements_account_file",
        ),
    )

    id: Mapped[PyUUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    account_id: Mapped[PyUUID] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"))
    provider: Mapped[str] = mapped_column(String(64), index=True)
    source_file_name: Mapped[str] = mapped_column(String(240))
    period_start: Mapped[date] = mapped_column(Date, index=True)
    period_end: Mapped[date] = mapped_column(Date, index=True)
    beginning_balance: Mapped[Numeric] = mapped_column(Numeric(18, 4))
    ending_balance: Mapped[Numeric] = mapped_column(Numeric(18, 4))
    transaction_count: Mapped[int] = mapped_column()
    transaction_net: Mapped[Numeric] = mapped_column(Numeric(18, 4))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    account: Mapped[AccountModel] = relationship(back_populates="checking_statements")
