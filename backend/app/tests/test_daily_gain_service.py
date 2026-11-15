from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

from app.application.daily_gain_service import DailyGainService
from app.core.time import EASTERN
from app.domain.common import Money
from app.domain.portfolio.entities import Holding, Security
from app.infrastructure.market_data.yahoo_finance import (
    MarketDataUnavailableError,
    MarketHistoryPoint,
    SecurityMarketSnapshot,
)

THU, FRI, MON, TUE = date(2026, 11, 12), date(2026, 11, 13), date(2026, 11, 16), date(2026, 11, 17)


def _et(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=EASTERN).astimezone(UTC)


SATURDAY_NOON = _et(date(2026, 11, 14), 12)


def _snapshot(symbol: str, bars: list[tuple[date, str]], previous_close: str | None = None, quote_date=None, current=None):
    history = tuple(MarketHistoryPoint(date=day, close=Decimal(close)) for day, close in bars)
    latest = history[-1].close
    prior = Decimal(previous_close) if previous_close is not None else (history[-2].close if len(history) > 1 else latest)
    price = Decimal(current) if current is not None else latest
    return SecurityMarketSnapshot(
        symbol=symbol,
        name=symbol,
        currency="USD",
        current_price=price,
        previous_close=prior,
        change=price - prior,
        change_percent=Decimal("0"),
        history=history,
        quote_date=quote_date,
    )


class FakeProvider:
    """Intraday quotes for exchange-traded symbols; daily NAV bars for funds."""

    def __init__(self, intraday=None, daily=None) -> None:
        self.intraday = intraday or {}
        self.daily = daily or {}

    def fetch_intraday_security(self, symbol: str) -> SecurityMarketSnapshot:
        if symbol not in self.intraday:
            raise MarketDataUnavailableError("no intraday bars")
        return self.intraday[symbol]

    def fetch_security(self, symbol: str, range_: str = "5d") -> SecurityMarketSnapshot:
        if symbol not in self.daily:
            raise MarketDataUnavailableError("no data")
        return self.daily[symbol]


def _holding(
    symbol: str,
    quantity: str,
    *,
    as_of: datetime,
    security_type: str = "etf",
    account_id=None,
    account_name: str = "Brokerage",
    imported_daily_gain: str | None = None,
    imported_daily_gain_percent: str | None = None,
    provider: str = "",
    market_value: str = "1200.00",
) -> Holding:
    return Holding(
        id=uuid4(),
        account_id=account_id or uuid4(),
        account_name=account_name,
        security=Security(id=uuid4(), symbol=symbol, name=symbol, security_type=security_type, currency="USD"),
        quantity=Decimal(quantity),
        cost_basis=Money.usd("1000.00"),
        market_value=Money.usd(market_value),
        price=Money.usd("120.00"),
        as_of=as_of,
        imported_daily_gain_loss=Money.usd(imported_daily_gain) if imported_daily_gain is not None else None,
        imported_daily_gain_loss_percent=(
            Decimal(imported_daily_gain_percent) if imported_daily_gain_percent is not None else None
        ),
        provider=provider,
    )


# XLI traded Friday: previous close 169.44, final 168.78 (-0.66).
XLI_FRIDAY = _snapshot("XLI", [(FRI, "169.00"), (FRI, "168.78")], previous_close="169.44")
# FBGRX NAVs: Thursday 264.20, Friday 269.49.
FBGRX_THROUGH_FRIDAY = _snapshot("FBGRX", [(THU, "264.20"), (FRI, "269.49")], quote_date=FRI)


def test_weekend_keeps_fridays_stock_change() -> None:
    holding = _holding("XLI", "10", as_of=SATURDAY_NOON)
    summary = DailyGainService(FakeProvider(intraday={"XLI": XLI_FRIDAY})).summarize([holding], now=SATURDAY_NOON)

    assert summary.holding_gains[holding.id].amount.amount == Decimal("-6.60")
    assert summary.price_changes["XLI"][0] == Decimal("-0.66")
    assert summary.current_prices["XLI"] == Decimal("168.78")


def test_weekend_keeps_fridays_mutual_fund_nav_change() -> None:
    holding = _holding("FBGRX", "10", as_of=SATURDAY_NOON, security_type="mutual_fund", provider="fidelity_access")
    summary = DailyGainService(FakeProvider(daily={"FBGRX": FBGRX_THROUGH_FRIDAY})).summarize(
        [holding], now=SATURDAY_NOON
    )

    gain = summary.holding_gains[holding.id]
    assert gain.amount.amount == Decimal("52.90")
    assert gain.percent == (Decimal("52.90") / Decimal("2642.00")) * Decimal("100")
    assert summary.price_changes["FBGRX"][0] == Decimal("5.29")


def test_monday_before_the_open_still_shows_fridays_session() -> None:
    holding = _holding("XLI", "10", as_of=SATURDAY_NOON)
    summary = DailyGainService(FakeProvider(intraday={"XLI": XLI_FRIDAY})).summarize(
        [holding], now=_et(MON, 9, 29)
    )

    assert summary.holding_gains[holding.id].amount.amount == Decimal("-6.60")


def test_new_session_resets_to_zero_at_the_open_until_a_new_price_arrives() -> None:
    stock = _holding("XLI", "10", as_of=SATURDAY_NOON)
    fund = _holding("FBGRX", "10", as_of=SATURDAY_NOON, security_type="mutual_fund")
    provider = FakeProvider(intraday={"XLI": XLI_FRIDAY}, daily={"FBGRX": FBGRX_THROUGH_FRIDAY})

    summary = DailyGainService(provider).summarize([stock, fund], now=_et(MON, 9, 30))

    assert summary.holding_gains[stock.id].amount.amount == Decimal("0.00")
    assert summary.holding_gains[fund.id].amount.amount == Decimal("0.00")
    assert summary.price_changes == {"XLI": (Decimal("0"), Decimal("0")), "FBGRX": (Decimal("0"), Decimal("0"))}
    assert summary.total.amount == Decimal("0.00")
    # Prices remain the latest known values while the change is reset.
    assert summary.current_prices == {"XLI": Decimal("168.78"), "FBGRX": Decimal("269.49")}


def test_stock_moves_live_during_the_session_against_the_prior_close() -> None:
    holding = _holding("XLI", "10", as_of=_et(MON, 10))
    monday = _snapshot("XLI", [(MON, "169.10"), (MON, "170.00")], previous_close="168.78")
    summary = DailyGainService(FakeProvider(intraday={"XLI": monday})).summarize([holding], now=_et(MON, 11))

    assert summary.holding_gains[holding.id].amount.amount == Decimal("12.20")
    assert summary.price_changes["XLI"][0] == Decimal("1.22")


def test_mutual_fund_stays_zero_all_session_then_shows_the_new_nav_change() -> None:
    holding = _holding("FBGRX", "10", as_of=_et(MON, 10), security_type="mutual_fund")
    service = DailyGainService(FakeProvider(daily={"FBGRX": FBGRX_THROUGH_FRIDAY}))
    assert service.summarize([holding], now=_et(MON, 15, 59)).holding_gains[holding.id].amount.amount == Decimal("0.00")

    monday_nav = _snapshot("FBGRX", [(FRI, "269.49"), (MON, "271.00")], quote_date=MON)
    evening = DailyGainService(FakeProvider(daily={"FBGRX": monday_nav})).summarize([holding], now=_et(MON, 19))
    assert evening.holding_gains[holding.id].amount.amount == Decimal("15.10")

    # Monday's NAV change remains on display until Tuesday's open.
    before_open = DailyGainService(FakeProvider(daily={"FBGRX": monday_nav})).summarize([holding], now=_et(TUE, 9))
    assert before_open.holding_gains[holding.id].amount.amount == Decimal("15.10")


def test_fund_nav_newer_than_the_last_daily_bar_is_used() -> None:
    holding = _holding("FBGRX", "10", as_of=_et(MON, 19), security_type="mutual_fund")
    posted = _snapshot("FBGRX", [(THU, "264.20"), (FRI, "269.49")], quote_date=MON, current="271.00")
    summary = DailyGainService(FakeProvider(daily={"FBGRX": posted})).summarize([holding], now=_et(MON, 19))

    assert summary.holding_gains[holding.id].amount.amount == Decimal("15.10")
    assert summary.current_prices["FBGRX"] == Decimal("271.00")


def test_market_holiday_does_not_start_a_new_session() -> None:
    wednesday, thanksgiving = date(2026, 11, 25), date(2026, 11, 26)
    holding = _holding("XLI", "10", as_of=_et(wednesday, 16))
    wednesday_quote = _snapshot("XLI", [(wednesday, "170.00")], previous_close="169.50")
    summary = DailyGainService(FakeProvider(intraday={"XLI": wednesday_quote})).summarize(
        [holding], now=_et(thanksgiving, 12)
    )

    assert summary.holding_gains[holding.id].amount.amount == Decimal("5.00")


def test_cash_is_always_zero() -> None:
    holding = _holding("SPAXX", "3508.08", as_of=SATURDAY_NOON, security_type="cash", market_value="3508.08")
    summary = DailyGainService(FakeProvider()).summarize([holding], now=SATURDAY_NOON)

    assert summary.holding_gains[holding.id].amount.amount == Decimal("0")
    assert summary.price_changes == {}


def test_totals_and_account_breakdown() -> None:
    brokerage, roth = uuid4(), uuid4()
    holdings = [
        _holding("XLI", "10", as_of=SATURDAY_NOON, account_id=brokerage, account_name="Brokerage"),
        _holding("FBGRX", "10", as_of=SATURDAY_NOON, account_id=roth, account_name="Roth IRA", security_type="mutual_fund"),
    ]
    provider = FakeProvider(intraday={"XLI": XLI_FRIDAY}, daily={"FBGRX": FBGRX_THROUGH_FRIDAY})

    summary = DailyGainService(provider).summarize(holdings, now=SATURDAY_NOON)
    assert summary.total.amount == Decimal("46.30")
    assert [account.account_name for account in summary.by_account] == ["Brokerage", "Roth IRA"]

    scoped = DailyGainService(provider).summarize(holdings, account_id=brokerage, now=SATURDAY_NOON)
    assert scoped.total.amount == Decimal("-6.60")
    assert len(scoped.by_account) == 1


def test_brokerage_statement_figure_is_used_only_for_its_own_session() -> None:
    friday_download = _et(FRI, 17)
    holding = _holding("XLI", "10", as_of=friday_download, imported_daily_gain="-7.00", imported_daily_gain_percent="-0.41")
    provider = FakeProvider(intraday={"XLI": XLI_FRIDAY})

    weekend = DailyGainService(provider).summarize([holding], now=SATURDAY_NOON)
    assert weekend.holding_gains[holding.id].amount.amount == Decimal("-7.00")
    assert weekend.holding_gains[holding.id].percent == Decimal("-0.41")

    monday = DailyGainService(provider).summarize([holding], now=_et(MON, 9, 45))
    assert monday.holding_gains[holding.id].amount.amount == Decimal("0.00")


def test_plaid_holdings_use_live_quotes_rather_than_imported_figures() -> None:
    holding = _holding(
        "XLI", "10", as_of=SATURDAY_NOON, imported_daily_gain="-92.48", provider="fidelity_access"
    )
    summary = DailyGainService(FakeProvider(intraday={"XLI": XLI_FRIDAY})).summarize([holding], now=SATURDAY_NOON)

    assert summary.holding_gains[holding.id].amount.amount == Decimal("-6.60")


def test_unquoted_security_uses_previous_snapshot_only_within_the_same_session() -> None:
    holding = _holding("UNKNOWN", "10", as_of=_et(FRI, 17))
    previous = {(holding.account_id, holding.security.id): Decimal("1150.00")}
    service = DailyGainService(FakeProvider())

    same_session = service.summarize([holding], previous_values=previous, now=SATURDAY_NOON)
    assert same_session.holding_gains[holding.id].amount.amount == Decimal("50.00")
    assert same_session.total_percent == (Decimal("50.00") / Decimal("1150.00")) * Decimal("100")

    stale = service.summarize([replace(holding)], previous_values=previous, now=_et(MON, 10))
    assert stale.holding_gains[holding.id].amount.amount == Decimal("0")


def test_unavailable_quote_with_no_history_is_zero() -> None:
    holding = _holding("UNKNOWN", "10", as_of=SATURDAY_NOON - timedelta(days=3))
    summary = DailyGainService(FakeProvider()).summarize([holding], now=SATURDAY_NOON)

    assert summary.holding_gains[holding.id].amount.amount == Decimal("0")


def test_an_unknown_symbol_does_not_break_the_whole_summary() -> None:
    import httpx

    class YahooRejectingOneSymbol(FakeProvider):
        def fetch_intraday_security(self, symbol: str) -> SecurityMarketSnapshot:
            if symbol == "BLUH":
                request = httpx.Request("GET", "https://query1.finance.yahoo.com/v8/finance/chart/BLUH")
                raise httpx.HTTPStatusError("404", request=request, response=httpx.Response(404, request=request))
            return super().fetch_intraday_security(symbol)

        def fetch_security(self, symbol: str, range_: str = "5d") -> SecurityMarketSnapshot:
            if symbol == "BLUH":
                request = httpx.Request("GET", "https://query1.finance.yahoo.com/v8/finance/chart/BLUH")
                raise httpx.HTTPStatusError("404", request=request, response=httpx.Response(404, request=request))
            return super().fetch_security(symbol, range_)

    good = _holding("XLI", "10", as_of=SATURDAY_NOON)
    unknown = _holding("BLUH", "5", as_of=SATURDAY_NOON)
    summary = DailyGainService(YahooRejectingOneSymbol(intraday={"XLI": XLI_FRIDAY})).summarize(
        [good, unknown], now=SATURDAY_NOON
    )

    assert summary.holding_gains[good.id].amount.amount == Decimal("-6.60")
    assert summary.holding_gains[unknown.id].amount.amount == Decimal("0")
    assert "BLUH" not in summary.current_prices
