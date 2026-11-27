"""Job registry and dispatcher shared by the Vercel queue consumer, cron and internal routes."""
from __future__ import annotations

import inspect
from typing import Any

from app.config import get_settings, redis_enabled
from app.jobs.cache import bust_rate_limit_cache, refresh_model_configs, refresh_rate_limit_cache
from app.jobs.deliver_webhook import deliver_webhook
from app.jobs.run_comparison import run_comparison
from app.jobs.score_outputs import score_outputs
from app.jobs.send_notification import send_notification
from app.queue import QueueRedisShim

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


async def run_job(name: str, payload: dict[str, Any] | None = None, delivery: dict[str, Any] | None = None) -> Any:
    """``delivery`` (Vercel queue consumer only): {"count": n, "max": N}, exposed as ctx["delivery"]."""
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
    return await func(ctx, **payload)
