import json
import re
from unittest.mock import AsyncMock, MagicMock

import fakeredis.aioredis
import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import tracing
from app.middleware.logging import TracingMiddleware
from app.middleware.rate_limit import RateLimitMiddleware
from app.services import request_log
from app.tracing import TraceState

UUID4_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")


@pytest.fixture(autouse=True)
def _clear_trace():
    tracing._current.set(None)
    yield
    tracing._current.set(None)


def _traced_app() -> FastAPI:
    app = FastAPI()

    @app.get("/ping")
    async def ping():
        return {"ok": True}

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.get("/boom")
    async def boom():
        raise RuntimeError("kaboom")

    @app.get("/items/{item_id}")
    async def item(item_id: str):
        return {"id": item_id}

    app.add_middleware(TracingMiddleware)
    return app


@pytest.fixture
def recorded(mocker):
    return mocker.patch("app.services.request_log.record_request", new=AsyncMock())


def test_generates_request_id_header(recorded):
    r = TestClient(_traced_app()).get("/ping")
    assert r.status_code == 200
    rid = r.headers["x-request-id"]
    assert UUID4_RE.match(rid)
    recorded.assert_awaited_once()
    state = recorded.await_args.args[0]
    assert state.request_id == rid
    assert state.status == 200
    assert state.route == "/ping"
    assert state.method == "GET"
    assert state.latency_ms is not None and state.latency_ms >= 0


def test_route_is_template_not_raw_path(recorded):
    TestClient(_traced_app()).get("/items/secret-value-123")
    assert recorded.await_args.args[0].route == "/items/{item_id}"


def test_route_template_includes_router_prefixes(recorded):
    """Nested/prefixed routers must log the full template, or /sdk/x and /dashboard/x collide."""
    from fastapi import APIRouter

    inner = APIRouter()

    @inner.get("/prompts/{prompt_id}/versions")
    async def versions(prompt_id: str):
        return {}

    sdk = APIRouter(prefix="/sdk")
    sdk.include_router(inner)
    dash = APIRouter(prefix="/dashboard")
    dash.include_router(inner)
    app = FastAPI()
    app.include_router(sdk)
    app.include_router(dash)
    app.add_middleware(TracingMiddleware)
    client = TestClient(app)
    client.get("/sdk/prompts/abc-123/versions")
    assert recorded.await_args.args[0].route == "/sdk/prompts/{prompt_id}/versions"
    client.get("/dashboard/prompts/abc-123/versions")
    assert recorded.await_args.args[0].route == "/dashboard/prompts/{prompt_id}/versions"


def test_unmatched_path_recorded_as_unmatched(recorded):
    r = TestClient(_traced_app()).get("/no/such/route/abc")
    assert r.status_code == 404
    assert recorded.await_args.args[0].route == "unmatched"


def test_echoes_valid_client_request_id(recorded):
    r = TestClient(_traced_app()).get("/ping", headers={"X-Request-ID": "ci-run-42"})
    assert r.headers["x-request-id"] == "ci-run-42"
    assert recorded.await_args.args[0].request_id == "ci-run-42"


@pytest.mark.parametrize("bad", ["a b", "x" * 500, "a;b"])
def test_rejects_malicious_request_id(recorded, bad):
    r = TestClient(_traced_app()).get("/ping", headers={"X-Request-ID": bad})
    assert UUID4_RE.match(r.headers["x-request-id"])
    assert recorded.await_args.args[0].request_id == r.headers["x-request-id"]


def test_unhandled_exception_returns_500_with_header_and_records_500(recorded):
    client = TestClient(_traced_app(), raise_server_exceptions=False)
    r = client.get("/boom")
    assert r.status_code == 500
    assert r.json() == {"error": "Internal server error"}
    assert UUID4_RE.match(r.headers["x-request-id"])
    state = recorded.await_args.args[0]
    assert state.status == 500
    assert state.request_id == r.headers["x-request-id"]


def test_record_failure_does_not_affect_response(mocker):
    mocker.patch(
        "app.services.request_log.record_request",
        new=AsyncMock(side_effect=RuntimeError("db down")),
    )
    r = TestClient(_traced_app()).get("/ping")
    assert r.status_code == 200
    assert "x-request-id" in r.headers


async def test_record_request_swallows_db_errors(mocker):
    mocker.patch("app.auth.dependencies._service_client", side_effect=RuntimeError("down"))
    await request_log.record_request(
        TraceState(request_id="r", method="GET", route="/x", status=200, latency_ms=1)
    )


async def test_record_request_is_bounded_when_db_hangs(mocker):
    """A hung insert must not hold the request open (the blocking call is abandoned)."""
    import time

    mocker.patch.object(request_log, "INSERT_TIMEOUT_S", 0.2)
    client = MagicMock()
    client.schema.return_value.from_.return_value.insert.return_value.execute.side_effect = (
        lambda: time.sleep(2)
    )
    mocker.patch("app.auth.dependencies._service_client", return_value=client)
    started = time.monotonic()
    await request_log.record_request(TraceState(request_id="r", method="GET", route="/x", status=200, latency_ms=1))
    assert time.monotonic() - started < 1.0


async def test_record_request_default_bound_is_about_one_second(mocker):
    """The default cap on the post-response insert is 1 s (worst case added to a request)."""
    import time

    client = MagicMock()
    client.schema.return_value.from_.return_value.insert.return_value.execute.side_effect = (
        lambda: time.sleep(3)
    )
    mocker.patch("app.auth.dependencies._service_client", return_value=client)
    started = time.monotonic()
    await request_log.record_request(TraceState(request_id="r", method="GET", route="/x", status=200, latency_ms=1))
    assert time.monotonic() - started < 1.6


async def test_record_request_inserts_expected_columns(mocker):
    client = MagicMock()
    mocker.patch("app.auth.dependencies._service_client", return_value=client)
    state = TraceState(
        request_id="r1", method="POST", route="/sdk/comparisons", status=201, latency_ms=12,
        org_id="org-1", api_key_id="key-1", key_prefix="lx_abcdef012345_",
        actor_type="api_key", actor_id="key-1", error_code=None,
    )
    await request_log.record_request(state)
    client.schema.assert_called_with("private")
    client.schema.return_value.from_.assert_called_with("api_request_log")
    row = client.schema.return_value.from_.return_value.insert.call_args.args[0]
    assert row == {
        "request_id": "r1", "org_id": "org-1", "api_key_id": "key-1",
        "key_prefix": "lx_abcdef012345_", "actor_type": "api_key", "actor_id": "key-1",
        "method": "POST", "route": "/sdk/comparisons", "status": 201,
        "latency_ms": 12, "error_code": None, "prompt_slug": None, "sdk_version": None,
    }


def test_health_not_recorded(recorded):
    r = TestClient(_traced_app()).get("/health")
    assert r.status_code == 200
    assert "x-request-id" in r.headers
    recorded.assert_not_awaited()


def test_log_line_has_no_query_or_auth(recorded, capsys):
    TestClient(_traced_app()).get("/ping?secret=1", headers={"Authorization": "Bearer topsecret"})
    out = capsys.readouterr().out
    line = json.loads(out.strip().splitlines()[-1])
    assert line["route"] == "/ping"
    assert {"request_id", "method", "status", "duration_ms"} <= set(line)
    assert "topsecret" not in out
    assert "secret=1" not in out


async def test_rate_limited_response_is_recorded(recorded):
    app = FastAPI()

    @app.get("/ping")
    async def ping():
        return {"ok": True}

    app.state.redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    app.add_middleware(RateLimitMiddleware, limit=1)
    app.add_middleware(TracingMiddleware)  # added last = outermost
    h = {"authorization": "Bearer t"}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        assert (await c.get("/ping", headers=h)).status_code == 200
        r = await c.get("/ping", headers=h)
    assert r.status_code == 429
    assert "x-request-id" in r.headers
    assert recorded.await_args.args[0].status == 429


async def test_rate_limited_sdk_request_keeps_its_route_template(recorded):
    """A 429 short-circuits before routing; it must still be logged under its route
    template (not 'unmatched') or the usage page's /sdk/% filter drops it."""
    from fastapi import APIRouter

    app = FastAPI()
    sdk = APIRouter(prefix="/sdk")

    @sdk.get("/prompts/{prompt_id}")
    async def prompt(prompt_id: str):
        return {"ok": True}

    app.include_router(sdk)
    app.state.redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    app.add_middleware(RateLimitMiddleware, limit=1)
    app.add_middleware(TracingMiddleware)
    h = {"authorization": "Bearer t"}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        assert (await c.get("/sdk/prompts/abc123", headers=h)).status_code == 200
        r = await c.get("/sdk/prompts/abc123", headers=h)
        r404 = await c.get("/nope/xyz", headers=h)
    assert r.status_code == 429
    assert recorded.await_args_list[1].args[0].route == "/sdk/prompts/{prompt_id}"  # template, never the raw path
    assert recorded.await_args_list[2].args[0].route == "unmatched"  # no route matches: stays unmatched
    assert r404.status_code in (404, 429)


def test_main_app_registers_tracing_outermost():
    from app.main import app

    assert app.user_middleware[0].cls is TracingMiddleware
