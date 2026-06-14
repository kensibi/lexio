from __future__ import annotations
import time
from typing import Callable, TypeVar
from .errors import LexioRateLimitError, LexioNetworkError

T = TypeVar("T")

BACKOFF_DELAYS_MS = [250, 500, 1000]


def with_retry(fn: Callable[[], T]) -> T:
    last_error: Exception = RuntimeError("unreachable")
    for attempt in range(len(BACKOFF_DELAYS_MS) + 1):
        try:
            return fn()
        except LexioRateLimitError as e:
            last_error = e
            if attempt >= len(BACKOFF_DELAYS_MS):
                break
            delay_ms = max(e.retry_after_ms, BACKOFF_DELAYS_MS[attempt])
            time.sleep(delay_ms / 1000)
        except LexioNetworkError as e:
            last_error = e
            if attempt >= len(BACKOFF_DELAYS_MS):
                break
            time.sleep(BACKOFF_DELAYS_MS[attempt] / 1000)
        except Exception:
            raise
    raise last_error


async def async_with_retry(fn: Callable[[], object]) -> object:
    import asyncio
    last_error: Exception = RuntimeError("unreachable")
    for attempt in range(len(BACKOFF_DELAYS_MS) + 1):
        try:
            return await fn()  # type: ignore[misc]
        except LexioRateLimitError as e:
            last_error = e
            if attempt >= len(BACKOFF_DELAYS_MS):
                break
            delay_ms = max(e.retry_after_ms, BACKOFF_DELAYS_MS[attempt])
            await asyncio.sleep(delay_ms / 1000)
        except LexioNetworkError as e:
            last_error = e
            if attempt >= len(BACKOFF_DELAYS_MS):
                break
            await asyncio.sleep(BACKOFF_DELAYS_MS[attempt] / 1000)
        except Exception:
            raise
    raise last_error
