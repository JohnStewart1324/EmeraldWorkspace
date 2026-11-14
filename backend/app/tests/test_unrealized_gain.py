from datetime import UTC, datetime
from decimal import Decimal
from uuid import uuid4

from app.domain.common import Money
from app.domain.portfolio.entities import Holding, Security, is_cash_equivalent
from app.interfaces.schemas import HoldingResponse


def test_is_cash_equivalent_recognizes_money_market_symbols() -> None:
    security = Security(
        id=uuid4(),
        symbol="SPAXX**",
        name="Fidelity Government Money Market",
        security_type="money_market",
        currency="USD",
    )

    assert is_cash_equivalent(security)


def test_is_cash_equivalent_recognizes_common_cash_fund_symbols_case_insensitively() -> None:
    for symbol in ("VMFXX", "SPRXX", "VMMXX", "FZDXX", "spaxx*"):
        security = Security(
            id=uuid4(),
            symbol=symbol,
            name="Cash reserve",
            security_type="mutual_fund",
            currency="USD",
        )
        assert is_cash_equivalent(security)


def test_money_market_holding_has_zero_unrealized_gain() -> None:
    security = Security(
        id=uuid4(),
        symbol="SPAXX",
        name="Fidelity Government Money Market",
        security_type="money_market",
        currency="USD",
    )
    holding = Holding(
        id=uuid4(),
        account_id=uuid4(),
        account_name="Brokerage",
        security=security,
        quantity=Decimal("5000"),
        cost_basis=Money.usd("4800.00"),
        market_value=Money.usd("5000.00"),
        price=Money.usd("1.00"),
        as_of=datetime.now(UTC),
    )

    assert holding.unrealized_gain_loss.amount == Decimal("0")
    assert holding.unrealized_gain_loss_percent == Decimal("0")


def test_invested_holdings_gain_excludes_money_market() -> None:
    stock = Holding(
        id=uuid4(),
        account_id=uuid4(),
        account_name="Brokerage",
        security=Security(
            id=uuid4(),
            symbol="VTI",
            name="Vanguard Total Stock Market ETF",
            security_type="etf",
            currency="USD",
        ),
        quantity=Decimal("10"),
        cost_basis=Money.usd("1000.00"),
        market_value=Money.usd("1200.00"),
        price=Money.usd("120.00"),
        as_of=datetime.now(UTC),
    )
    cash = Holding(
        id=uuid4(),
        account_id=uuid4(),
        account_name="Brokerage",
        security=Security(
            id=uuid4(),
            symbol="SPAXX",
            name="Fidelity Government Money Market",
            security_type="money_market",
            currency="USD",
        ),
        quantity=Decimal("5000"),
        cost_basis=Money.usd("4800.00"),
        market_value=Money.usd("5000.00"),
        price=Money.usd("1.00"),
        as_of=stock.as_of,
    )

    invested = [holding for holding in (stock, cash) if not is_cash_equivalent(holding.security)]
    gain = sum(
        holding.market_value.amount - holding.cost_basis.amount for holding in invested
    )

    assert gain == Decimal("200.00")


def test_holding_response_adjusts_broker_total_gain_by_live_value_delta() -> None:
    holding = Holding(
        id=uuid4(),
        account_id=uuid4(),
        account_name="Brokerage",
        security=Security(
            id=uuid4(),
            symbol="VTI",
            name="Vanguard Total Stock Market ETF",
            security_type="etf",
            currency="USD",
        ),
        quantity=Decimal("10"),
        # These are the latest institution-reported Plaid values.
        cost_basis=Money.usd("1000.00"),
        market_value=Money.usd("1200.00"),
        price=Money.usd("120.00"),
        as_of=datetime.now(UTC),
    )

    response = HoldingResponse.from_domain(holding, live_price=Decimal("130.00"))

    assert response.market_value.amount == Decimal("1300.00")
    assert response.unrealized_gain_loss.amount == Decimal("300.00")
    assert response.unrealized_gain_loss_percent == 30.0
