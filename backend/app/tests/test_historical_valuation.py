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


def test_reconstructs_current_holdings_without_transaction_history():
    holdings = [
        SimpleNamespace(
            symbol="ABC",
            security_type="equity",
            quantity=Decimal("15"),
            market_value=Decimal("1650"),
        )
    ]

    points = BrokerageHistoryReconstructor(FakeHistoryProvider()).reconstruct(
        holdings, [], date(2026, 1, 5)
    )

    assert points == []


def test_reconstruction_covers_at_least_a_full_month_with_recent_activity():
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
            trade_date=date(2026, 1, 4),
            quantity=Decimal("15"),
            amount=Decimal("1500"),
        )
    ]

    points = BrokerageHistoryReconstructor(FakeHistoryProvider()).reconstruct(
        holdings, transactions, date(2026, 1, 31)
    )

    assert points[0][0] == date(2026, 1, 4)
    assert points[-1][0] == date(2026, 1, 31)


def test_future_activity_does_not_create_unsupported_history():
    holdings = [
        SimpleNamespace(
            symbol="ABC",
            security_type="equity",
            quantity=Decimal("15"),
            market_value=Decimal("1650"),
        )
    ]
    security = SimpleNamespace(symbol="ABC", security_type="equity")
    future_transaction = SimpleNamespace(
        security=security,
        trade_date=date(2026, 1, 6),
        quantity=Decimal("5"),
        amount=Decimal("500"),
    )

    points = BrokerageHistoryReconstructor(FakeHistoryProvider()).reconstruct(
        holdings, [future_transaction], date(2026, 1, 5)
    )

    assert points == []


def test_sparse_market_history_does_not_backfill_missing_dates():
    holdings = [
        SimpleNamespace(
            symbol="ABC",
            security_type="equity",
            quantity=Decimal("15"),
            market_value=Decimal("1650"),
        )
    ]

    class SparseHistoryProvider:
        def fetch_history(self, symbol, start_date, end_date):
            return (SimpleNamespace(date=end_date, close=Decimal("110")),)

    points = BrokerageHistoryReconstructor(SparseHistoryProvider()).reconstruct(
        holdings, [], date(2026, 1, 5)
    )

    assert points == []


def test_market_symbols_are_validated_before_use_in_yahoo_urls() -> None:
    from app.infrastructure.market_data.yahoo_finance import is_market_data_symbol

    for symbol in ("VTI", "BRK.B", "^GSPC", "BTC-USD", "EURUSD=X", "fbgrx", "XLI*"):
        assert is_market_data_symbol(symbol), symbol
    for symbol in ("../v7/finance/quote", "VTI?range=max", "A/B", "VTI#x", "", "SPAXX", "A" * 30):
        assert not is_market_data_symbol(symbol), symbol
