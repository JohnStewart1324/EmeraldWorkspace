from decimal import Decimal

import pytest

from app.infrastructure.market_data.yahoo_finance import (
    DAILY_QUOTE_RANGE,
    MarketDataUnavailableError,
    VALID_RANGES,
    YahooFinanceProvider,
    is_market_data_symbol,
    normalize_market_symbol,
)


def test_normalize_market_symbol_strips_fidelity_suffix() -> None:
    assert normalize_market_symbol("SPAXX**") == "SPAXX"


def test_is_market_data_symbol_rejects_cash() -> None:
    assert is_market_data_symbol("FSELX")
    assert not is_market_data_symbol("SPAXX**")


def test_parse_yahoo_chart_response() -> None:
    payload = {
        "chart": {
            "result": [
                {
                    "meta": {
                        "symbol": "FSELX",
                        "longName": "Fidelity Select Semiconductors Portfolio",
                        "currency": "USD",
                        "regularMarketPrice": 74.14,
                        "previousClose": 72.5,
                    },
                    "timestamp": [1_704_067_200, 1_704_153_600],
                    "indicators": {"quote": [{"close": [72.5, 74.14]}]},
                }
            ]
        }
    }

    from app.infrastructure.market_data.yahoo_finance import _parse_chart_response

    snapshot = _parse_chart_response("FSELX", payload)

    assert snapshot.symbol == "FSELX"
    assert snapshot.current_price == Decimal("74.14")
    assert snapshot.previous_close == Decimal("72.5")
    assert snapshot.change == Decimal("1.64")
    assert len(snapshot.history) == 2
    assert snapshot.history[-1].close == Decimal("74.14")


def test_daily_quote_range_is_supported() -> None:
    assert DAILY_QUOTE_RANGE in VALID_RANGES


def test_fetch_security_rejects_money_market() -> None:
    provider = YahooFinanceProvider()
    with pytest.raises(MarketDataUnavailableError):
        provider.fetch_security("SPAXX")
