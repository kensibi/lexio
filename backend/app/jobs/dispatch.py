"""Job registry and dispatcher shared by the Vercel queue consumer, cron and internal routes."""
from __future__ import annotations

import inspect
import time
from typing import Any

from app.config import get_settings, redis_enabled
from app.jobs.cache import bust_rate_limit_cache, refresh_model_configs, refresh_rate_limit_cache
from app.jobs.deliver_webhook import deliver_webhook
from app.jobs.run_comparison import run_comparison
from app.jobs.score_outputs import score_outputs
from app.jobs.send_notification import send_notification
from app.queue import QueueRedisShim
from app.services import request_log
from app.tracing import normalize_request_id, start_trace

JOBS = {
    f.__name__: f
    for f in (
        run_comparison,
        score_outputs,
        deliver_webhook,
        bust_rate_limit_cache,
        refresh_rate_limit_cache,
        refresh_model_configs,
        send_notification,
    )
}
# Jobs that may be triggered by Vercel Cron (mirror of ARQ cron_jobs).
CRON_JOBS = frozenset({"refresh_model_configs", "send_notification"})
# Jobs that only make sense when Redis is configured.
REDIS_JOBS = frozenset({"refresh_model_configs", "refresh_rate_limit_cache", "bust_rate_limit_cache"})


class UnknownJob(Exception):
    """Job name not in the allowlist (permanent)."""


class InvalidPayload(Exception):
    """Payload does not match the job signature (permanent)."""


async def run_job(
    name: str,
    payload: dict[str, Any] | None = None,
    delivery: dict[str, Any] | None = None,
    request_id: str | None = None,
    org_id: str | None = None,
) -> Any:
    """``delivery`` (Vercel queue consumer only): {"count": n, "max": N}, exposed as ctx["delivery"].

    ``request_id`` (from the queue envelope): run the job under that trace id and
    record a ``JOB`` row in api_request_log. Not part of the job payload.
    """
    func = JOBS.get(name) if isinstance(name, str) else None
    if func is None:
        raise UnknownJob(name)
    payload = payload or {}
    try:
        inspect.signature(func).bind({}, **payload)
    except TypeError as exc:
        raise InvalidPayload(str(exc)) from exc

    if name in REDIS_JOBS:
        if not redis_enabled(get_settings().REDIS_URL):
            return {"skipped": True, "reason": "redis disabled"}
        ctx: dict = {}  # these jobs create their own redis client
    else:
        ctx = {"redis": QueueRedisShim()}
    if delivery:
        ctx["delivery"] = delivery
    if request_id is None:
        return await func(ctx, **payload)

    # Traced run: execute under the originating request id and leave one JOB
    # row in api_request_log so GET /sdk/trace/{id} shows what the request queued.
    state = start_trace(normalize_request_id(request_id))
    state.method = "JOB"
    state.route = f"job:{name}"
    state.org_id = str(org_id) if org_id else None
    started = time.monotonic()
    try:
        result = await func(ctx, **payload)
        state.status = 200
        return result
    except BaseException:
        state.status = 500
        raise
    finally:
        state.latency_ms = int((time.monotonic() - started) * 1000)
        try:
            await request_log.record_request(state)
        except Exception:
            pass
