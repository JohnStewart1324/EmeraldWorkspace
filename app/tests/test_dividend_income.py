from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.time import eastern_date
from app.domain.portfolio.income import income_amount, is_investment_income
from app.infrastructure.database import Base
from app.infrastructure.models import AccountModel, InvestmentTransactionModel
from app.infrastructure.repositories import SQLAlchemyPortfolioReadRepository


@pytest.mark.parametrize(
    ("kind", "description"),
    [
        ("dividend", "FIDELITY BLUE CHIP GROWTH"),
        ("qualified_dividend", "VTI"),
        ("non_qualified_dividend", "XLI"),
        ("interest", "SPAXX"),
        ("long_term_capital_gain", "FSELX distribution"),
        ("cash", "DIVIDEND RECEIVED FIDELITY SELECT SEMICONDUCTORS"),  # pre-subtype Plaid rows
        ("dividend_received_fidelity_government_money_market_(spaxx)_(cash)", "GOVT MONEY MARKET"),
        ("interest_earned", "FDIC INSURED DEPOSIT"),
        ("long-term_cap_gain", "FIDELITY SELECT PORTFOLIOS"),
    ],
)
def test_income_is_recognized_across_sources(kind: str, description: str) -> None:
    assert is_investment_income(kind, description)


@pytest.mark.parametrize(
    ("kind", "description"),
    [
        ("dividend_reinvestment", "FBGRX"),
        ("reinvestment_fidelity_blue_chip_growth", "FBGRX"),
        ("buy", "VTI"),
        ("sell", "XLI"),
        ("you_bought_us_treasury_bill", "US TREASURY INTEREST AT MATURITY"),
        ("fee", "MARGIN INTEREST"),
        ("cash", "MARGIN INTEREST CHARGED"),
        ("deposit", "ELECTRONIC FUNDS TRANSFER"),
        ("cash", "FOREIGN TAX WITHHOLDING ON DIVIDEND"),
        ("return_of_capital", "XLI"),
    ],
)
def test_reinvestments_trades_and_charges_are_not_income(kind: str, description: str) -> None:
    assert not is_investment_income(kind, description)


def test_income_amount_is_positive_for_both_sign_conventions() -> None:
    assert income_amount("fidelity_access", Decimal("-12.34")) == Decimal("12.34")  # Plaid
    assert income_amount("fidelity_csv", Decimal("12.34")) == Decimal("12.34")  # statement import


def _month_start(offset: int) -> date:
    today = eastern_date()
    year, month = today.year, today.month - offset
    while month <= 0:
        year, month = year - 1, month + 12
    return date(year, month, 1)


def test_monthly_income_sums_investment_accounts_and_zero_fills() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    with sessionmaker(bind=engine)() as session:
        brokerage = AccountModel(id=uuid4(), provider="fidelity_access", provider_account_id="b", name="Individual",
                                 mask="7067", account_type="brokerage", institution_name="Fidelity", currency="USD")
        roth = AccountModel(id=uuid4(), provider="fidelity_csv", provider_account_id="r", name="ROTH IRA",
                            mask="5603", account_type="roth_ira", institution_name="Fidelity", currency="USD")
        checking = AccountModel(id=uuid4(), provider="fidelity_access", provider_account_id="c", name="Checking",
                                mask="7580", account_type="checking", institution_name="Chase", currency="USD")
        session.add_all([brokerage, roth, checking])

        def txn(account, kind, description, day, amount, provider):
            session.add(InvestmentTransactionModel(
                account_id=account.id, provider=provider, provider_transaction_id=str(uuid4()),
                transaction_type=kind, trade_date=day, amount=Decimal(amount), description=description,
            ))

        this_month, two_ago, old = _month_start(0), _month_start(2), _month_start(13)
        txn(brokerage, "qualified_dividend", "VTI", this_month, "-10.00", "fidelity_access")
        txn(brokerage, "dividend_reinvestment", "VTI", this_month, "10.00", "fidelity_access")
        txn(roth, "dividend_received", "SPAXX", this_month, "2.50", "fidelity_csv")
        txn(brokerage, "interest", "SPAXX", two_ago, "-1.25", "fidelity_access")
        txn(brokerage, "dividend", "Outside the window", old, "-99.00", "fidelity_access")
        txn(checking, "interest", "Checking interest", this_month, "-5.00", "fidelity_access")
        session.commit()

        income = SQLAlchemyPortfolioReadRepository(session)._monthly_income()

    assert len(income) == 12
    assert income[0].month == _month_start(11) and income[-1].month == this_month
    by_month = {entry.month: entry.amount.amount for entry in income}
    assert by_month[this_month] == Decimal("12.50")
    assert by_month[two_ago] == Decimal("1.25")
    assert sum(by_month.values()) == Decimal("13.75")

