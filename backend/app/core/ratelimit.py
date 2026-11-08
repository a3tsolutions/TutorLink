"""A small in-memory failure counter for login attempts.

It lives in the process, so it resets on restart and is per instance. That is acceptable for this
project (Render free plan runs one instance). Swap for a shared store if the API ever scales out.
"""
import time
from collections import deque
from collections.abc import Callable

_MAX_KEYS = 10_000


class FailureThrottle:
    def __init__(self, max_failures: int, window_seconds: int, clock: Callable[[], float] = time.monotonic) -> None:
        self._max = max_failures
        self._window = window_seconds
        self._clock = clock
        self._failures: dict[str, deque[float]] = {}

    def _prune(self, key: str) -> deque[float]:
        now = self._clock()
        events = self._failures.get(key)
        if events is None:
            return deque()
        while events and now - events[0] >= self._window:
            events.popleft()
        if not events:
            self._failures.pop(key, None)
            return deque()
        return events

    def retry_after(self, key: str) -> int | None:
        """Seconds to wait when the key is blocked, otherwise None."""
        events = self._prune(key)
        if len(events) < self._max:
            return None
        return max(1, int(self._window - (self._clock() - events[0])) + 1)

    def record_failure(self, key: str) -> None:
        if len(self._failures) >= _MAX_KEYS and key not in self._failures:
            self._evict_oldest()
        self._failures.setdefault(key, deque()).append(self._clock())

    def reset(self, key: str) -> None:
        self._failures.pop(key, None)

    def _evict_oldest(self) -> None:
        for key in list(self._failures):
            self._prune(key)
        if len(self._failures) >= _MAX_KEYS:
            oldest = min(self._failures, key=lambda k: self._failures[k][-1])
            self._failures.pop(oldest, None)
