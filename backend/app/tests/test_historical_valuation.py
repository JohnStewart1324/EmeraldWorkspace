from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace

from app.infrastructure.market_data.historical_valuation import BrokerageHistoryReconstructor


class FakeHistoryProvider:
    def fetch_history(self, symbol, start_date, end_date):
        return tuple(
            SimpleNamespace(date=day, close=Decimal("100" if day < date(2026, 1, 3) else "110"))
            for day in _dates(start_date, end_date)
        )


def _dates(start, end):
    day = start
    while day <= end:
        yield day
        day += timedelta(days=1)


def test_reconstructs_positions_backwards_from_latest_holdings():
    security = SimpleNamespace(symbol="ABC", security_type="equity")
    holdings = [
        SimpleNamespace(
            symbol="ABC",
            security_type="equity",
            quantity=Decimal("15"),
            market_value=Decimal("1650"),
        )
    ]
    transactions = [
        SimpleNamespace(
            security=security,
            trade_date=date(2026, 1, 2),
            quantity=Decimal("10"),
            amount=Decimal("1000"),
        ),
        SimpleNamespace(
            security=security,
            trade_date=date(2026, 1, 4),
            quantity=Decimal("5"),
            amount=Decimal("500"),
        ),
    ]

    points = BrokerageHistoryReconstructor(FakeHistoryProvider()).reconstruct(
        holdings, transactions, date(2026, 1, 5)
    )

    values = dict(points)
    assert values[date(2026, 1, 2)] == Decimal("1000")
    assert values[date(2026, 1, 4)] == Decimal("1650")
    assert values[date(2026, 1, 5)] == Decimal("1650")


def test_cash_transactions_are_reversed_from_current_cash():
    holdings = [
        SimpleNamespace(
            symbol="SPAXX",
            security_type="money_market",
            quantity=Decimal("100"),
            market_value=Decimal("100"),
        )
    ]
    transactions = [
        SimpleNamespace(
            security=None,
            trade_date=date(2026, 1, 1),
            quantity=None,
            amount=Decimal("25"),
        )
    ]

    points = BrokerageHistoryReconstructor(FakeHistoryProvider()).reconstruct(
        holdings, transactions, date(2026, 1, 3)
    )

    assert dict(points)[date(2026, 1, 1)] == Decimal("100")
