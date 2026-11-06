from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from app.domain.common import Money
from app.domain.portfolio.entities import Holding, is_cash_equivalent
from app.infrastructure.market_data.yahoo_finance import (
    DAILY_QUOTE_RANGE,
    MarketDataUnavailableError,
    YahooFinanceProvider,
    is_market_data_symbol,
    normalize_market_symbol,
)


@dataclass(frozen=True)
class HoldingDailyGain:
    amount: Money
    percent: Decimal


@dataclass(frozen=True)
class AccountDailyGain:
    account_id: UUID
    account_name: str
    amount: Money
    percent: Decimal


@dataclass(frozen=True)
class DailyGainSummary:
    holding_gains: dict[UUID, HoldingDailyGain]
    total: Money
    total_percent: Decimal
    by_account: tuple[AccountDailyGain, ...]


class DailyGainService:
    def __init__(self, provider: YahooFinanceProvider | None = None) -> None:
        self._provider = provider or YahooFinanceProvider()

    def summarize(
        self,
        holdings: list[Holding],
        *,
        account_id: UUID | None = None,
        quotes: dict[str, _DailyQuote] | None = None,
        previous_values: dict[tuple[UUID, UUID], Decimal] | None = None,
    ) -> DailyGainSummary:
        scoped_holdings = holdings
        if account_id is not None:
            scoped_holdings = [holding for holding in holdings if holding.account_id == account_id]

        needs_yahoo = any(
            holding.imported_daily_gain_loss is None
            and (previous_values or {}).get((holding.account_id, holding.security.id)) is None
            and not is_cash_equivalent(holding.security)
            for holding in scoped_holdings
        )
        resolved_quotes = (
            quotes
            if quotes is not None
            else (
                self._fetch_quotes(scoped_holdings, previous_values=previous_values)
                if needs_yahoo
                else {}
            )
        )
        holding_gains: dict[UUID, HoldingDailyGain] = {}
        account_amounts: dict[UUID, Decimal] = {}
        account_previous_values: dict[UUID, Decimal] = {}
        account_names: dict[UUID, str] = {}
        total_amount = Decimal("0")
        total_previous_value = Decimal("0")

        for holding in scoped_holdings:
            account_names[holding.account_id] = holding.account_name
            if is_cash_equivalent(holding.security):
                holding_gains[holding.id] = HoldingDailyGain(
                    amount=Money.usd("0"),
                    percent=Decimal("0"),
                )
                continue

            if holding.imported_daily_gain_loss is not None:
                position_gain = holding.imported_daily_gain_loss.amount
                percent = holding.imported_daily_gain_loss_percent
                previous_value = (holding.market_value.amount - position_gain).quantize(
                    Decimal("0.01")
                )
                if percent is None and previous_value:
                    percent = (position_gain / previous_value) * Decimal("100")
                elif percent is None:
                    percent = Decimal("0")

                holding_gains[holding.id] = HoldingDailyGain(
                    amount=holding.imported_daily_gain_loss,
                    percent=percent,
                )
                total_amount += position_gain
                total_previous_value += previous_value
                account_amounts[holding.account_id] = (
                    account_amounts.get(holding.account_id, Decimal("0")) + position_gain
                )
                account_previous_values[holding.account_id] = (
                    account_previous_values.get(holding.account_id, Decimal("0")) + previous_value
                )
                continue

            previous_value = (previous_values or {}).get(
                (holding.account_id, holding.security.id)
            )
            if previous_value is not None:
                position_gain = (holding.market_value.amount - previous_value).quantize(
                    Decimal("0.01")
                )
                percent = (
                    (position_gain / previous_value) * Decimal("100")
                    if previous_value
                    else Decimal("0")
                )
                holding_gains[holding.id] = HoldingDailyGain(
                    amount=Money(position_gain, holding.market_value.currency),
                    percent=percent,
                )
                total_amount += position_gain
                total_previous_value += previous_value
                account_amounts[holding.account_id] = (
                    account_amounts.get(holding.account_id, Decimal("0")) + position_gain
                )
                account_previous_values[holding.account_id] = (
                    account_previous_values.get(holding.account_id, Decimal("0")) + previous_value
                )
                continue

            symbol = normalize_market_symbol(holding.security.symbol)
            quote = resolved_quotes.get(symbol)
            if quote is None:
                holding_gains[holding.id] = HoldingDailyGain(
                    amount=Money.usd("0"),
                    percent=Decimal("0"),
                )
                continue

            position_gain = (quote.change * holding.quantity).quantize(Decimal("0.01"))
            holding_gains[holding.id] = HoldingDailyGain(
                amount=Money(position_gain, holding.market_value.currency),
                percent=quote.change_percent,
            )

            previous_value = (quote.previous_close * holding.quantity).quantize(Decimal("0.01"))
            total_amount += position_gain
            total_previous_value += previous_value
            account_amounts[holding.account_id] = (
                account_amounts.get(holding.account_id, Decimal("0")) + position_gain
            )
            account_previous_values[holding.account_id] = (
                account_previous_values.get(holding.account_id, Decimal("0")) + previous_value
            )

        total_percent = Decimal("0")
        if total_previous_value:
            total_percent = (total_amount / total_previous_value) * Decimal("100")

        by_account = tuple(
            AccountDailyGain(
                account_id=account_key,
                account_name=account_names[account_key],
                amount=Money(account_amounts[account_key]).rounded(),
                percent=(
                    (account_amounts[account_key] / account_previous_values[account_key])
                    * Decimal("100")
                    if account_previous_values[account_key]
                    else Decimal("0")
                ),
            )
            for account_key in sorted(account_amounts, key=lambda key: account_names[key])
        )

        return DailyGainSummary(
            holding_gains=holding_gains,
            total=Money(total_amount).rounded(),
            total_percent=total_percent,
            by_account=by_account,
        )

    def _fetch_quotes(
        self,
        holdings: list[Holding],
        *,
        previous_values: dict[tuple[UUID, UUID], Decimal] | None = None,
    ) -> dict[str, _DailyQuote]:
        symbols = sorted(
            {
                normalize_market_symbol(holding.security.symbol)
                for holding in holdings
                if holding.imported_daily_gain_loss is None
                and (previous_values or {}).get((holding.account_id, holding.security.id)) is None
                and is_market_data_symbol(holding.security.symbol)
                and not is_cash_equivalent(holding.security)
            }
        )
        if not symbols:
            return {}

        quotes: dict[str, _DailyQuote] = {}
        with ThreadPoolExecutor(max_workers=min(8, len(symbols))) as executor:
            futures = {
                executor.submit(self._fetch_quote, symbol): symbol for symbol in symbols
            }
            for future in as_completed(futures):
                symbol = futures[future]
                try:
                    quotes[symbol] = future.result()
                except MarketDataUnavailableError:
                    continue
        return quotes

    def _fetch_quote(self, symbol: str) -> _DailyQuote:
        snapshot = self._provider.fetch_security(symbol, range_=DAILY_QUOTE_RANGE)
        return _DailyQuote(
            change=snapshot.change,
            change_percent=snapshot.change_percent,
            previous_close=snapshot.previous_close,
        )


@dataclass(frozen=True)
class _DailyQuote:
    change: Decimal
    change_percent: Decimal
    previous_close: Decimal
