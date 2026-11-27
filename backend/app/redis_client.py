"""Serverless-safe Redis client factory (works with Upstash rediss:// URLs and VM redis://)."""
import os

import redis.asyncio as aioredis

from app.config import Settings, redis_enabled

VERCEL_DEFAULT_MAX_CONNECTIONS = 5


def get_redis_client(settings: Settings) -> aioredis.Redis | None:
    """Return an async Redis client, or None when Redis is disabled.

    Short timeouts keep a Redis outage from stalling requests (callers fail open).
    rediss:// enables TLS automatically in redis-py.
    """
    if not redis_enabled(settings.REDIS_URL):
        return None
    max_conn = settings.REDIS_MAX_CONNECTIONS
    if max_conn is None and os.environ.get("VERCEL"):
        max_conn = VERCEL_DEFAULT_MAX_CONNECTIONS
    return aioredis.from_url(
        settings.REDIS_URL.strip(),
        decode_responses=True,
        socket_timeout=settings.REDIS_SOCKET_TIMEOUT,
        socket_connect_timeout=settings.REDIS_CONNECT_TIMEOUT,
        health_check_interval=settings.REDIS_HEALTH_CHECK_INTERVAL,
        max_connections=max_conn,
    )


async def quota_exhausted(redis, key: str) -> bool:
    """Fail-open quota check: True only if the key exists and is <= 0."""
    if redis is None:
        return False
    try:
        val = await redis.get(key)
        return bool(val) and int(val) <= 0
    except Exception:
        return False
