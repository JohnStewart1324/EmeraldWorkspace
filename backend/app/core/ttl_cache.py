"""A small in-process cache: each key is fetched once, then reused until it expires."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from typing import Generic, TypeVar

K = TypeVar("K")
V = TypeVar("V")


class SingleFlightCache(Generic[K, V]):
    """Keeps values for ttl_seconds. When many threads ask for the same missing
    key at once, one fetches it and the rest wait for that result.

    `on_error` lists exceptions that are cached as None (so a failing lookup is
    not retried on every request); other exceptions propagate uncached.
    """

    def __init__(self, ttl_seconds: float, on_error: tuple[type[BaseException], ...] = ()) -> None:
        self._ttl = ttl_seconds
        self._on_error = on_error
        self._entries: dict[K, tuple[float, V | None]] = {}
        self._locks: dict[K, threading.Lock] = {}
        self._guard = threading.Lock()

    def get_or_fetch(self, key: K, fetch: Callable[[], V]) -> V | None:
        entry = self._entries.get(key)
        if entry and entry[0] > time.monotonic():
            return entry[1]
        with self._guard:
            lock = self._locks.setdefault(key, threading.Lock())
            if len(self._entries) > 5000:
                now = time.monotonic()
                for stale in [k for k, (expires, _) in self._entries.items() if expires <= now]:
                    self._entries.pop(stale, None)
        with lock:
            entry = self._entries.get(key)
            if entry and entry[0] > time.monotonic():
                return entry[1]
            try:
                value: V | None = fetch()
            except self._on_error:
                value = None
            self._entries[key] = (time.monotonic() + self._ttl, value)
            return value
