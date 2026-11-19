from app.core.rate_limit import SlidingWindowLimiter


def test_sliding_window_allows_the_limit_then_waits_for_the_oldest_use():
    limiter = SlidingWindowLimiter(limit=2, window_seconds=60)
    assert limiter.check("a", now=0) is None
    assert limiter.check("a", now=10) is None
    assert limiter.check("a", now=20) == 40
    assert limiter.check("b", now=20) is None
    assert limiter.check("a", now=60) is None
