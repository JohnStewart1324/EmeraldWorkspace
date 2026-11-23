"""The shared quote cache: one Yahoo fetch per symbol per minute, whatever the traffic."""

import threading
import time

from app.application.daily_gain_service import QuoteCache


def test_many_requests_at_once_fetch_a_symbol_only_once():
    cache = QuoteCache(ttl_seconds=60)
    calls = []

    def fetch():
        calls.append(1)
        time.sleep(0.05)
        return "quote"

    results = []
    threads = [threading.Thread(target=lambda: results.append(cache.get_or_fetch(("VTI", False), fetch))) for _ in range(20)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert results == ["quote"] * 20
    assert len(calls) == 1


def test_quotes_expire_and_failures_are_not_retried_every_time():
    cache = QuoteCache(ttl_seconds=0.05)
    calls = []

    def failing():
        calls.append(1)
        raise ValueError("no data")

    assert cache.get_or_fetch(("ZZZZ", False), failing) is None
    assert cache.get_or_fetch(("ZZZZ", False), failing) is None
    assert len(calls) == 1
    time.sleep(0.06)
    assert cache.get_or_fetch(("ZZZZ", False), lambda: "fresh") == "fresh"
