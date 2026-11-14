from decimal import Decimal

import pytest

from app.infrastructure.market_data.yahoo_finance import (
    DAILY_QUOTE_RANGE,
    INTRADAY_QUOTE_INTERVAL,
    INTRADAY_QUOTE_RANGE,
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


def test_parse_yahoo_chart_uses_prior_session_when_previous_close_matches_latest_close() -> None:
    payload = {
        "chart": {
            "result": [{
                "meta": {
                    "symbol": "XLI",
                    "regularMarketPrice": 168.89,
                    "previousClose": 168.89,
                },
                "timestamp": [1_704_067_200, 1_704_153_600],
                "indicators": {"quote": [{"close": [162.67, 168.89]}]},
            }]
        }
    }

    from app.infrastructure.market_data.yahoo_finance import _parse_chart_response

    snapshot = _parse_chart_response("XLI", payload)

    assert snapshot.previous_close == Decimal("162.67")
    assert snapshot.change == Decimal("6.22")


def test_parse_yahoo_chart_treats_float_noise_as_duplicate_close() -> None:
    payload = {
        "chart": {
            "result": [{
                "meta": {
                    "symbol": "XLI",
                    "regularMarketPrice": 168.89,
                    "previousClose": 168.88999938964844,
                },
                "timestamp": [1_704_067_200, 1_704_153_600],
                "indicators": {"quote": [{"close": [162.6699981689453, 168.88999938964844]}]},
            }]
        }
    }

    from app.infrastructure.market_data.yahoo_finance import _parse_chart_response

    snapshot = _parse_chart_response("XLI", payload)

    assert snapshot.previous_close == Decimal("162.6699981689453")
    assert snapshot.change == Decimal("6.2200018310547")


def test_parse_daily_chart_without_previous_close_uses_prior_session() -> None:
    payload = {
        "chart": {
            "result": [{
                "meta": {
                    "symbol": "FBGRX",
                    "regularMarketPrice": 264.20,
                },
                "timestamp": [1_704_067_200, 1_704_153_600, 1_704_240_000],
                "indicators": {"quote": [{"close": [276.58, 260.23, 264.200012]}]},
            }]
        }
    }

    from app.infrastructure.market_data.yahoo_finance import _parse_chart_response

    snapshot = _parse_chart_response("FBGRX", payload)

    assert snapshot.previous_close == Decimal("260.23")
    assert snapshot.change == Decimal("3.970012")


def test_daily_quote_range_is_supported() -> None:
    assert DAILY_QUOTE_RANGE in VALID_RANGES


def test_parse_intraday_chart_uses_latest_bar_for_live_gain() -> None:
    payload = {
        "chart": {
            "result": [{
                "meta": {
                    "symbol": "XLI",
                    "regularMarketPrice": 168.89,
                    "previousClose": 162.67,
                },
                "timestamp": [1_704_067_200, 1_704_153_600],
                "indicators": {"quote": [{"close": [168.80, 168.86]}]},
            }]
        }
    }

    from app.infrastructure.market_data.yahoo_finance import _parse_chart_response

    snapshot = _parse_chart_response("XLI", payload, intraday=True)

    assert snapshot.current_price == Decimal("168.86")
    assert snapshot.previous_close == Decimal("162.67")
    assert snapshot.change == Decimal("6.19")


def test_intraday_constants_use_one_day_one_minute_bars() -> None:
    assert INTRADAY_QUOTE_RANGE == "1d"
    assert INTRADAY_QUOTE_INTERVAL == "1m"


def test_fetch_security_rejects_money_market() -> None:
    provider = YahooFinanceProvider()
    with pytest.raises(MarketDataUnavailableError):
        provider.fetch_security("SPAXX")
