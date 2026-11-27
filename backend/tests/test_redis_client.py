import fakeredis.aioredis
import redis.exceptions as rexc
from unittest.mock import AsyncMock

from app.config import Settings
from app.redis_client import get_redis_client, quota_exhausted

BASE = dict(_env_file=None)


def _clear(monkeypatch):
    for k in ("REDIS_URL", "KV_URL", "VERCEL", "REDIS_MAX_CONNECTIONS", "REDIS_SOCKET_TIMEOUT"):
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
    assert c.connection_pool.max_connections >= 2**31  # unbounded on VM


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
