from datetime import UTC, date, datetime

import pytest

from app.core.market_calendar import current_session, is_trading_day, nyse_holidays, previous_trading_day
from app.core.time import EASTERN


def _et(*parts: int) -> datetime:
    return datetime(*parts, tzinfo=EASTERN).astimezone(UTC)


def test_2026_nyse_holiday_schedule() -> None:
    assert nyse_holidays(2026) == {
        date(2026, 1, 1),
        date(2026, 1, 19),
        date(2026, 2, 16),
        date(2026, 4, 3),  # Good Friday
        date(2026, 5, 25),
        date(2026, 6, 19),
        date(2026, 7, 3),  # Independence Day observed (July 4 is a Saturday)
        date(2026, 9, 7),
        date(2026, 11, 26),
        date(2026, 12, 25),
    }


def test_observed_holiday_rules() -> None:
    assert not is_trading_day(date(2027, 6, 18))  # Juneteenth on Saturday -> Friday
    assert not is_trading_day(date(2023, 1, 2))  # New Year's Day on Sunday -> Monday
    assert is_trading_day(date(2021, 12, 31))  # New Year's Day on Saturday is not moved back
    assert not is_trading_day(date(2025, 1, 9))  # National Day of Mourning


def test_juneteenth_starts_in_2022() -> None:
    assert is_trading_day(date(2021, 6, 18))
    assert not is_trading_day(date(2022, 6, 20))


def test_previous_trading_day_skips_weekends_and_holidays() -> None:
    assert previous_trading_day(date(2026, 11, 16)) == date(2026, 11, 13)
    assert previous_trading_day(date(2026, 11, 27)) == date(2026, 11, 25)


@pytest.mark.parametrize(
    ("moment", "expected"),
    [
        (_et(2026, 11, 14, 12, 0), date(2026, 11, 13)),  # Saturday
        (_et(2026, 11, 16, 9, 29), date(2026, 11, 13)),  # Monday before the open
        (_et(2026, 11, 16, 9, 30), date(2026, 11, 16)),  # Monday at the open
        (_et(2026, 11, 16, 23, 59), date(2026, 11, 16)),  # after the close
        (_et(2026, 11, 17, 0, 30), date(2026, 11, 16)),  # overnight
        (_et(2026, 11, 26, 12, 0), date(2026, 11, 25)),  # Thanksgiving
        (_et(2026, 11, 27, 10, 0), date(2026, 11, 27)),  # day after Thanksgiving (early close)
        (_et(2026, 3, 9, 9, 45), date(2026, 3, 9)),  # first trading day after the DST change
    ],
)
def test_current_session(moment: datetime, expected: date) -> None:
    assert current_session(moment) == expected


def test_naive_moment_is_treated_as_utc() -> None:
    assert current_session(datetime(2026, 11, 16, 14, 30)) == date(2026, 11, 16)  # 9:30 ET
    assert current_session(datetime(2026, 11, 16, 14, 29)) == date(2026, 11, 13)
