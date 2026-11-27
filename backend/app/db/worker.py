"""asyncpg pool for the lexio_worker role used by background jobs."""
from __future__ import annotations

import os

import asyncpg

from app.config import get_settings

_pool: asyncpg.Pool | None = None


def _pool_kwargs(dsn: str) -> dict:
    """Pool sizing (env-overridable) and pgbouncer-safe options.

    Supabase transaction pooler (port 6543 / pooler.supabase.com) does not support
    prepared statements, so the asyncpg statement cache must be disabled.
    Defaults match the previous VM behaviour (min 1, max 5).
    """
    kwargs: dict = {
        "min_size": int(os.getenv("DB_POOL_MIN_SIZE", "0" if os.getenv("VERCEL") else "1")),
        "max_size": int(os.getenv("DB_POOL_MAX_SIZE", "5")),
    }
    if ":6543" in dsn or "pooler.supabase.com" in dsn:
        kwargs["statement_cache_size"] = 0
    return kwargs


async def get_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        settings = get_settings()
        _pool = await asyncpg.create_pool(settings.DATABASE_URL, **_pool_kwargs(settings.DATABASE_URL))
    return _pool


async def close_pool() -> None:
    global _pool
    if _pool:
        await _pool.close()
        _pool = None


# Aliases used by app.main lifespan
async def init_worker_pool(database_url: str) -> None:
    global _pool
    if _pool is None:
        _pool = await asyncpg.create_pool(database_url, **_pool_kwargs(database_url))


async def close_worker_pool() -> None:
    await close_pool()
