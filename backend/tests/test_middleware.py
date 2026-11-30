import pytest
import json
import fakeredis.aioredis
from unittest.mock import AsyncMock, MagicMock, patch
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.requests import Request
from starlette.responses import JSONResponse

from app.middleware.rate_limit import RateLimitMiddleware
from app.middleware.logging import TracingMiddleware


def _make_app_with_rate_limit(redis_instance=None, limit=60):
    app = FastAPI()
    app.add_middleware(RateLimitMiddleware, limit=limit)

    @app.get("/ping")
    async def ping():
        return {"ok": True}

    if redis_instance is not None:
        app.state.redis = redis_instance
    return app


def test_rate_limit_no_auth_passes():
    app = _make_app_with_rate_limit()
    client = TestClient(app)
    response = client.get("/ping")
    assert response.status_code == 200


def test_rate_limit_no_redis_passes():
    app = _make_app_with_rate_limit(redis_instance=None)
    client = TestClient(app)
    response = client.get("/ping", headers={"authorization": "Bearer test-token"})
    assert response.status_code == 200


def _aclient(app):
    import httpx
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t")


async def test_rate_limit_exceeded():
    redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    app = _make_app_with_rate_limit(redis_instance=redis, limit=2)
    h = {"authorization": "Bearer test-token"}
    async with _aclient(app) as c:
        assert (await c.get("/ping", headers=h)).status_code == 200
        assert (await c.get("/ping", headers=h)).status_code == 200
        response = await c.get("/ping", headers=h)
    assert response.status_code == 429
    assert response.headers["retry-after"] == "60"


async def test_rate_limit_sets_ttl_atomically():
    redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    app = _make_app_with_rate_limit(redis_instance=redis, limit=5)
    async with _aclient(app) as c:
        await c.get("/ping", headers={"authorization": "Bearer t"})
    keys = [k async for k in redis.scan_iter("lx:*:rl:*")]
    assert len(keys) == 1
    assert 0 < await redis.ttl(keys[0]) <= 120


def test_rate_limit_fails_open_on_redis_errors():
    import redis.exceptions as rexc
    mock_redis = MagicMock()
    mock_redis.pipeline.side_effect = rexc.ConnectionError("down")
    app = _make_app_with_rate_limit(redis_instance=mock_redis, limit=1)
    client = TestClient(app, raise_server_exceptions=False)
    assert client.get("/ping", headers={"authorization": "Bearer t"}).status_code == 200

    pipe = MagicMock()
    pipe.__aenter__ = AsyncMock(return_value=pipe)
    pipe.__aexit__ = AsyncMock(return_value=False)
    pipe.execute = AsyncMock(side_effect=rexc.TimeoutError("slow"))
    mock_redis.pipeline.side_effect = None
    mock_redis.pipeline.return_value = pipe
    assert client.get("/ping", headers={"authorization": "Bearer t"}).status_code == 200


def test_logging_middleware_sets_request_id(mocker):
    mocker.patch("app.services.request_log.record_request", new=AsyncMock())
    app = FastAPI()
    app.add_middleware(TracingMiddleware)

    @app.get("/log-test")
    async def log_test():
        return {"ok": True}

    client = TestClient(app)
    response = client.get("/log-test")
    assert response.status_code == 200
    assert "x-request-id" in response.headers
