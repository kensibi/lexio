import pytest
import json
import fakeredis.aioredis
from unittest.mock import AsyncMock, MagicMock, patch
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.requests import Request
from starlette.responses import JSONResponse

from app.middleware.rate_limit import RateLimitMiddleware
from app.middleware.logging import RequestLoggingMiddleware


def _make_app_with_rate_limit(redis_instance=None, limit=60):
    app = FastAPI()
    app.add_middleware(RateLimitMiddleware, limit=limit)

    @app.get("/ping")
    async def ping():
        return {"ok": True}

    if redis_instance is not None:
        app.state.redis = redis_instance
    return app


def test_rate_limit_no_org_id_passes():
    app = _make_app_with_rate_limit()
    client = TestClient(app)
    response = client.get("/ping")
    assert response.status_code == 200


def test_rate_limit_no_redis_passes():
    app = _make_app_with_rate_limit(redis_instance=None)
    client = TestClient(app)
    response = client.get("/ping", headers={"x-org-id": "org-1"})
    assert response.status_code == 200


def test_rate_limit_exceeded():
    import time
    from unittest.mock import AsyncMock

    bucket = int(time.time() // 60)
    key = f"lx:development:rl:org-test:{bucket}"

    # Mock async redis that returns count > limit
    mock_redis = AsyncMock()
    mock_redis.incr = AsyncMock(return_value=100)
    mock_redis.expire = AsyncMock(return_value=True)

    app = _make_app_with_rate_limit(redis_instance=mock_redis, limit=2)

    client = TestClient(app, raise_server_exceptions=False)
    response = client.get("/ping", headers={"x-org-id": "org-test"})
    assert response.status_code == 429
    assert response.headers["retry-after"] == "60"


def test_logging_middleware_sets_request_id():
    app = FastAPI()
    app.add_middleware(RequestLoggingMiddleware)

    @app.get("/log-test")
    async def log_test():
        return {"ok": True}

    client = TestClient(app)
    response = client.get("/log-test")
    assert response.status_code == 200
    assert "x-request-id" in response.headers
