import fakeredis
import fakeredis.aioredis
import redis.exceptions as rexc
from unittest.mock import AsyncMock

from app.config import Settings
from app.redis_client import get_redis_client, quota_exhausted

BASE = dict(_env_file=None)


def _clear(monkeypatch):
    for k in ("REDIS_URL", "KV_URL", "REDIS_HOST_REDIS_URL", "REDIS_HOST_KV_URL", "VERCEL", "REDIS_MAX_CONNECTIONS", "REDIS_SOCKET_TIMEOUT"):
        monkeypatch.delenv(k, raising=False)


def test_factory_disabled_returns_none(monkeypatch):
    _clear(monkeypatch)
    for v in ("none", "", "off"):
        assert get_redis_client(Settings(REDIS_URL=v, **BASE)) is None


def test_factory_options_vm_default(monkeypatch):
    _clear(monkeypatch)
    c = get_redis_client(Settings(REDIS_URL="redis://localhost:6379/0", **BASE))
    kw = c.connection_pool.connection_kwargs
    assert kw["socket_timeout"] == 2.0
    assert kw["socket_connect_timeout"] == 2.0
    assert kw["health_check_interval"] == 30
    assert kw["decode_responses"] is True
    assert c.connection_pool.max_connections == 50
    assert c.connection_pool.timeout == 2.0


def test_factory_vercel_rediss_small_pool(monkeypatch):
    _clear(monkeypatch)
    monkeypatch.setenv("VERCEL", "1")
    c = get_redis_client(Settings(REDIS_URL="rediss://default:pw@x.upstash.io:6379", **BASE))
    assert c.connection_pool.max_connections == 5
    assert c.connection_pool.connection_class.__name__ == "SSLConnection"


def test_factory_env_overrides(monkeypatch):
    _clear(monkeypatch)
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("REDIS_MAX_CONNECTIONS", "9")
    monkeypatch.setenv("REDIS_SOCKET_TIMEOUT", "1")
    c = get_redis_client(Settings(REDIS_URL="redis://h:6379/0", **BASE))
    assert c.connection_pool.max_connections == 9
    assert c.connection_pool.connection_kwargs["socket_timeout"] == 1.0


def test_env_precedence(monkeypatch):
    _clear(monkeypatch)
    assert Settings(**BASE).REDIS_URL == "redis://localhost:6379/0"
    monkeypatch.setenv("KV_URL", "rediss://kv")
    assert Settings(**BASE).REDIS_URL == "rediss://kv"
    monkeypatch.setenv("REDIS_URL", "rediss://explicit")
    assert Settings(**BASE).REDIS_URL == "rediss://explicit"
    monkeypatch.setenv("REDIS_URL", "none")
    s = Settings(**BASE)
    assert s.REDIS_URL == "none" and get_redis_client(s) is None


def test_prefixed_fallbacks_and_precedence(monkeypatch):
    _clear(monkeypatch)
    monkeypatch.setenv("REDIS_HOST_KV_URL", "  rediss://hkv  ")
    assert Settings(**BASE).REDIS_URL == "rediss://hkv"
    monkeypatch.setenv("REDIS_HOST_REDIS_URL", " rediss://hredis ")
    assert Settings(**BASE).REDIS_URL == "rediss://hredis"
    monkeypatch.setenv("KV_URL", " rediss://kv ")
    assert Settings(**BASE).REDIS_URL == "rediss://kv"
    monkeypatch.setenv("REDIS_URL", "none")
    s = Settings(**BASE)
    assert s.REDIS_URL == "none" and get_redis_client(s) is None


async def test_quota_exhausted_semantics():
    r = fakeredis.aioredis.FakeRedis(decode_responses=True)
    assert await quota_exhausted(r, "k") is False
    await r.set("k", "0")
    assert await quota_exhausted(r, "k") is True
    await r.set("k", "5")
    assert await quota_exhausted(r, "k") is False
    assert await quota_exhausted(None, "k") is False


async def test_quota_fails_open():
    r = AsyncMock()
    r.get.side_effect = rexc.ConnectionError("down")
    assert await quota_exhausted(r, "k") is False
    r.get.side_effect = rexc.TimeoutError("slow")
    assert await quota_exhausted(r, "k") is False


async def test_pool_waits_then_succeeds(monkeypatch):
    import asyncio
    import fakeredis
    _clear(monkeypatch)
    monkeypatch.setenv("REDIS_MAX_CONNECTIONS", "1")
    c = get_redis_client(Settings(REDIS_URL="redis://h:6379/0", **BASE))
    pool = c.connection_pool
    assert isinstance(pool, __import__("redis.asyncio", fromlist=["x"]).BlockingConnectionPool)
    fake = fakeredis.FakeServer()
    pool.connection_class = __import__("fakeredis.aioredis", fromlist=["x"]).FakeAsyncRedisConnection
    pool.connection_kwargs["server"] = fake
    pool.connection_kwargs.pop("health_check_interval", None)
    results = await asyncio.gather(c.incr("k"), c.incr("k"))
    assert sorted(results) == [1, 2]
    await c.aclose()


async def test_pool_exhaustion_fails_open_in_middleware():
    import asyncio
    import httpx
    from fastapi import FastAPI
    from redis.asyncio import BlockingConnectionPool, Redis
    from app.middleware.rate_limit import RateLimitMiddleware

    class Slow(fakeredis.aioredis.FakeAsyncRedisConnection):
        async def send_packed_command(self, *a, **kw):
            await asyncio.sleep(0.3)
            return await super().send_packed_command(*a, **kw)

    pool = BlockingConnectionPool(max_connections=1, timeout=0.05, connection_class=Slow,
                                  server=fakeredis.FakeServer())
    r = Redis(connection_pool=pool)
    app = FastAPI()
    app.add_middleware(RateLimitMiddleware, limit=1)

    @app.get("/ping")
    async def ping():
        return {"ok": True}

    app.state.redis = r
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        h = {"authorization": "Bearer t"}
        res = await asyncio.gather(*[c.get("/ping", headers=h) for _ in range(3)])
    assert all(x.status_code in (200, 429) for x in res)
    assert any(x.status_code == 200 for x in res)
    await r.aclose()
