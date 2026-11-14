from __future__ import annotations

from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo


# Use the IANA zone so this remains correct across EST/EDT transitions.
EASTERN = ZoneInfo("America/New_York")


def eastern_now() -> datetime:
    return datetime.now(EASTERN)


def eastern_date(value: datetime | None = None) -> date:
    if value is None:
        return eastern_now().date()
    # Every persisted timestamp is written in UTC. SQLite returns them without
    # tzinfo, and astimezone() would otherwise treat a naive value as the host's
    # local time, shifting evening-Pacific snapshots onto the next Eastern day.
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(EASTERN).date()
