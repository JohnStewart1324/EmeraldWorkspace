"""Per-user limits for expensive or outward-facing actions.

The API gateway throttles all traffic, but one signed-in user could still
trigger many data exports or report emails within that budget. These limits
are kept in memory per server instance, so they reset on restart and are
approximate when several instances run; they are a guard against abuse, not
a billing control.
"""

import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, status


class SlidingWindowLimiter:
    def __init__(self, limit: int, window_seconds: float) -> None:
        self.limit = limit
        self.window_seconds = window_seconds
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str, now: float | None = None) -> float | None:
        """Record one use; return seconds to wait instead when over the limit."""
        current = time.monotonic() if now is None else now
        with self._lock:
            events = self._events[key]
            while events and current - events[0] >= self.window_seconds:
                events.popleft()
            if len(events) >= self.limit:
                return self.window_seconds - (current - events[0])
            events.append(current)
            return None

    def enforce(self, key: str, action: str) -> None:
        retry_after = self.check(key)
        if retry_after is not None:
            minutes = max(1, round(retry_after / 60))
            raise HTTPException(
                status.HTTP_429_TOO_MANY_REQUESTS,
                f"Too many {action} requests. Try again in about {minutes} minute{'s' if minutes != 1 else ''}.",
                headers={"Retry-After": str(max(1, int(retry_after)))},
            )

    def reset(self) -> None:
        with self._lock:
            self._events.clear()


data_export_limiter = SlidingWindowLimiter(limit=10, window_seconds=60 * 60)
report_email_limiter = SlidingWindowLimiter(limit=10, window_seconds=60 * 60)
