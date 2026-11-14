from datetime import UTC, date, datetime

from app.core.time import eastern_date


def test_naive_timestamps_are_treated_as_utc_not_host_local_time() -> None:
    # 21:17 UTC on Nov 14 is 16:17 Eastern on Nov 14, regardless of the host's
    # time zone. SQLite returns stored UTC values without tzinfo.
    assert eastern_date(datetime(2026, 11, 14, 21, 17)) == date(2026, 11, 14)
    assert eastern_date(datetime(2026, 11, 15, 3, 30)) == date(2026, 11, 14)


def test_aware_timestamps_convert_to_eastern() -> None:
    assert eastern_date(datetime(2026, 11, 15, 3, 30, tzinfo=UTC)) == date(2026, 11, 14)
    assert eastern_date(datetime(2026, 11, 15, 5, 0, tzinfo=UTC)) == date(2026, 11, 15)
