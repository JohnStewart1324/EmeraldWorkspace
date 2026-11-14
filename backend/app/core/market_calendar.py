"""US equity (NYSE) trading-session calendar.

Brokerages such as Fidelity show a position's "Today's Gain/Loss" and price
"Change" for the most recent trading session until the next session opens at
9:30 a.m. Eastern. Weekends and exchange holidays never start a new session,
so the previous session's figures remain on display through them.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from functools import lru_cache

from app.core.time import EASTERN

MARKET_OPEN = time(9, 30)

# Unscheduled full-day closures that no recurring rule can derive.
_SPECIAL_CLOSURES = frozenset({
    date(2018, 12, 5),  # National Day of Mourning, President George H. W. Bush
    date(2025, 1, 9),  # National Day of Mourning, President Jimmy Carter
})


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> date:
    first = date(year, month, 1)
    return first + timedelta(days=(weekday - first.weekday()) % 7 + 7 * (n - 1))


def _last_weekday(year: int, month: int, weekday: int) -> date:
    following = date(year + (month == 12), month % 12 + 1, 1)
    last = following - timedelta(days=1)
    return last - timedelta(days=(last.weekday() - weekday) % 7)


def _easter(year: int) -> date:
    # Anonymous Gregorian algorithm.
    a, b, c = year % 19, year // 100, year % 100
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * m + 114, 31)
    return date(year, month, day + 1)


def _observed(holiday: date) -> date:
    """NYSE closes the Friday before a Saturday holiday and the Monday after a Sunday one."""
    if holiday.weekday() == 5:
        return holiday - timedelta(days=1)
    if holiday.weekday() == 6:
        return holiday + timedelta(days=1)
    return holiday


@lru_cache(maxsize=64)
def nyse_holidays(year: int) -> frozenset[date]:
    holidays = {
        _nth_weekday(year, 1, 0, 3),  # Martin Luther King Jr. Day
        _nth_weekday(year, 2, 0, 3),  # Washington's Birthday
        _easter(year) - timedelta(days=2),  # Good Friday
        _last_weekday(year, 5, 0),  # Memorial Day
        _observed(date(year, 7, 4)),  # Independence Day
        _nth_weekday(year, 9, 0, 1),  # Labor Day
        _nth_weekday(year, 11, 3, 4),  # Thanksgiving Day
        _observed(date(year, 12, 25)),  # Christmas Day
    }
    # New Year's Day: a Saturday holiday is not observed on the prior Friday,
    # because that Friday is the last trading day of the previous year.
    new_year = date(year, 1, 1)
    if new_year.weekday() != 5:
        holidays.add(_observed(new_year))
    if year >= 2022:
        holidays.add(_observed(date(year, 6, 19)))  # Juneteenth
    holidays.update(day for day in _SPECIAL_CLOSURES if day.year == year)
    return frozenset(holidays)


def is_trading_day(day: date) -> bool:
    return day.weekday() < 5 and day not in nyse_holidays(day.year)


def previous_trading_day(day: date) -> date:
    """Return the latest trading day strictly before ``day``."""
    candidate = day - timedelta(days=1)
    while not is_trading_day(candidate):
        candidate -= timedelta(days=1)
    return candidate


def current_session(now: datetime | None = None) -> date:
    """Return the trading session whose daily figures should be displayed.

    That is the latest trading day whose 9:30 a.m. Eastern open has passed.
    Before the open, overnight, on weekends and on holidays, it remains the
    previous session.
    """
    moment = now or datetime.now(UTC)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    eastern = moment.astimezone(EASTERN)
    today = eastern.date()
    if is_trading_day(today) and eastern.time() >= MARKET_OPEN:
        return today
    return previous_trading_day(today)
