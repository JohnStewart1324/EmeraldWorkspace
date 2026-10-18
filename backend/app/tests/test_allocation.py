from datetime import UTC, datetime
from decimal import Decimal
from uuid import uuid4

from app.domain.common import Money
from app.domain.portfolio.entities import Holding, Security
from app.infrastructure.repositories import _build_allocation


def test_build_allocation_groups_symbols_and_skips_zero_value() -> None:
    account_id = uuid4()
    holdings = [
        _holding(account_id, "SPAXX**", Decimal("0")),
        _holding(account_id, "SPAXX**", Decimal("0")),
        _holding(account_id, "FSELX", Decimal("4100")),
        _holding(account_id, "FBGRX", Decimal("3580")),
        _holding(account_id, "FDCPX", Decimal("2310")),
    ]

    allocation = _build_allocation(holdings, Decimal("9990"))

    assert len(allocation) == 3
    assert [slice.label for slice in allocation] == ["FSELX", "FBGRX", "FDCPX"]


def _holding(account_id, symbol: str, market_value: Decimal) -> Holding:
    security = Security(
        id=uuid4(),
        symbol=symbol,
        name=symbol,
        security_type="mutual_fund",
        currency="USD",
    )
    return Holding(
        id=uuid4(),
        account_id=account_id,
        account_name="Brokerage",
        security=security,
        quantity=Decimal("1"),
        cost_basis=Money(market_value),
        market_value=Money(market_value),
        price=Money(market_value),
        as_of=datetime.now(UTC),
    )
