from decimal import Decimal
from uuid import uuid4

from app.application.daily_gain_service import DailyGainService
from app.domain.common import Money
from app.domain.portfolio.entities import Holding, Security
from app.infrastructure.market_data.yahoo_finance import SecurityMarketSnapshot


class FakeYahooProvider:
    def fetch_security(self, symbol: str, range_: str = "5d") -> SecurityMarketSnapshot:
        quotes = {
            "VTI": SecurityMarketSnapshot(
                symbol="VTI",
                name="Vanguard Total Stock Market ETF",
                currency="USD",
                current_price=Decimal("250.00"),
                previous_close=Decimal("248.00"),
                change=Decimal("2.00"),
                change_percent=Decimal("0.8064516129032258"),
                history=(),
            ),
            "VXUS": SecurityMarketSnapshot(
                symbol="VXUS",
                name="Vanguard Total International Stock ETF",
                currency="USD",
                current_price=Decimal("70.00"),
                previous_close=Decimal("69.00"),
                change=Decimal("1.00"),
                change_percent=Decimal("1.4492753623188406"),
                history=(),
            ),
        }
        return quotes[symbol]


def _holding(
    symbol: str,
    quantity: str,
    account_id=None,
    account_name="Brokerage",
    *,
    imported_daily_gain: str | None = None,
    imported_daily_gain_percent: str | None = None,
) -> Holding:
    account_id = account_id or uuid4()
    return Holding(
        id=uuid4(),
        account_id=account_id,
        account_name=account_name,
        security=Security(
            id=uuid4(),
            symbol=symbol,
            name=symbol,
            security_type="etf",
            currency="USD",
        ),
        quantity=Decimal(quantity),
        cost_basis=Money.usd("1000.00"),
        market_value=Money.usd("1200.00"),
        price=Money.usd("120.00"),
        as_of=__import__("datetime").datetime.now(__import__("datetime").UTC),
        imported_daily_gain_loss=(
            Money.usd(imported_daily_gain) if imported_daily_gain is not None else None
        ),
        imported_daily_gain_loss_percent=(
            Decimal(imported_daily_gain_percent) if imported_daily_gain_percent is not None else None
        ),
    )


def test_daily_gain_totals_and_account_breakdown() -> None:
    brokerage_id = uuid4()
    roth_id = uuid4()
    holdings = [
        _holding("VTI", "10", account_id=brokerage_id, account_name="Brokerage"),
        _holding("VXUS", "5", account_id=roth_id, account_name="Roth IRA"),
    ]

    summary = DailyGainService(provider=FakeYahooProvider()).summarize(holdings)

    assert summary.total.amount == Decimal("25.00")
    assert len(summary.by_account) == 2
    assert summary.holding_gains[holdings[0].id].amount.amount == Decimal("20.00")
    assert summary.holding_gains[holdings[1].id].amount.amount == Decimal("5.00")


def test_daily_gain_respects_account_filter() -> None:
    brokerage_id = uuid4()
    roth_id = uuid4()
    holdings = [
        _holding("VTI", "10", account_id=brokerage_id, account_name="Brokerage"),
        _holding("VXUS", "5", account_id=roth_id, account_name="Roth IRA"),
    ]

    summary = DailyGainService(provider=FakeYahooProvider()).summarize(
        holdings,
        account_id=brokerage_id,
    )

    assert summary.total.amount == Decimal("20.00")
    assert len(summary.by_account) == 1
    assert summary.by_account[0].account_name == "Brokerage"


def test_daily_gain_prefers_fidelity_import() -> None:
    roth_id = uuid4()
    holdings = [
        _holding(
            "ABC",
            "10",
            account_id=roth_id,
            account_name="Roth IRA",
            imported_daily_gain="-92.48",
            imported_daily_gain_percent="-4.44",
        ),
        _holding(
            "WTF",
            "5",
            account_id=roth_id,
            account_name="Roth IRA",
            imported_daily_gain="81.14",
            imported_daily_gain_percent="4.24",
        ),
    ]

    class FailingYahooProvider:
        def fetch_security(self, symbol: str, range_: str = "5d") -> SecurityMarketSnapshot:
            raise AssertionError("Yahoo should not be called when Fidelity daily gain is imported")

    summary = DailyGainService(provider=FailingYahooProvider()).summarize(holdings, account_id=roth_id)

    assert summary.total.amount == Decimal("-11.34")
    assert summary.holding_gains[holdings[0].id].percent == Decimal("-4.44")
    assert summary.holding_gains[holdings[1].id].percent == Decimal("4.24")


def test_daily_gain_uses_previous_holding_value_before_market_quote() -> None:
    account_id = uuid4()
    holding = _holding("UNKNOWN", "10", account_id=account_id)

    class FailingYahooProvider:
        def fetch_security(self, symbol: str, range_: str = "5d") -> SecurityMarketSnapshot:
            raise AssertionError("the stored prior value should be used first")

    summary = DailyGainService(provider=FailingYahooProvider()).summarize(
        [holding],
        previous_values={(holding.account_id, holding.security.id): Decimal("1150.00")},
    )

    assert summary.total.amount == Decimal("50.00")
    assert summary.total_percent == (Decimal("50.00") / Decimal("1150.00")) * Decimal("100")
    assert summary.holding_gains[holding.id].amount.amount == Decimal("50.00")
