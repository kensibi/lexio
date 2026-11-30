"""Job queue abstraction.

``enqueue(name, **payload)`` routes a background job to one of three backends,
chosen by the ``QUEUE_BACKEND`` env var:

- ``arq`` (default): Redis/ARQ worker, exactly the behaviour used on the VM.
- ``vercel``: publish to a Vercel Queues topic; ``app/queue_consumer.py`` consumes it.
- ``inline``: run the job in-process (local dev / tests only).
"""
from __future__ import annotations

import logging
import os
from typing import Any

from arq import create_pool
from arq.connections import RedisSettings

from app.config import get_settings
from app.tracing import current_trace

logger = logging.getLogger(__name__)

TOPIC = "lexio-jobs"
BACKENDS = ("arq", "vercel", "inline")


def queue_backend() -> str:
    backend = (os.environ.get("QUEUE_BACKEND") or "arq").strip().lower()
    if backend not in BACKENDS:
        raise RuntimeError(f"Invalid QUEUE_BACKEND={backend!r}; expected one of {BACKENDS}")
    return backend


async def enqueue(name: str, **payload: Any) -> None:
    backend = queue_backend()
    if backend == "arq":
        await _enqueue_arq(name, payload)
    elif backend == "vercel":
        await _enqueue_vercel(name, payload)
    else:
        await _enqueue_inline(name, payload)


async def _enqueue_arq(name: str, payload: dict[str, Any]) -> None:
    settings = get_settings()
    pool = await create_pool(RedisSettings.from_dsn(settings.REDIS_URL))
    try:
        await pool.enqueue_job(name, **payload)
    finally:
        await pool.aclose()


async def _enqueue_vercel(name: str, payload: dict[str, Any]) -> None:
    from vercel.queue import send  # lazy: only needed on Vercel

    message: dict[str, Any] = {"job": name, "payload": payload}
    trace = current_trace()
    if trace is not None:
        # Envelope-level (not in payload): job signatures are validated against the payload.
        message["request_id"] = trace.request_id
        if trace.org_id:
            # Lets the job's log row be attributed to the org, so GET /sdk/trace/{id} returns it.
            message["org_id"] = trace.org_id
    await send(TOPIC, message)


async def _enqueue_inline(name: str, payload: dict[str, Any]) -> None:
    from app.jobs.dispatch import run_job

    await run_job(name, payload)


class QueueRedisShim:
    """Stand-in for ARQ's ``ctx["redis"]``: ``enqueue_job`` goes through ``enqueue``.

    Other attributes delegate to an optional real redis client.
    """

    def __init__(self, client: Any = None) -> None:
        self._client = client

    async def enqueue_job(self, name: str, *args: Any, **kwargs: Any) -> None:
        if args:
            raise TypeError("enqueue_job shim only supports keyword arguments")
        await enqueue(name, **kwargs)

    def __getattr__(self, item: str) -> Any:
        if self._client is None:
            raise AttributeError(item)
        return getattr(self._client, item)
