"""What the usage dashboard needs recorded at request time: prompt slug, SDK version, and verified-only
attribution of rate-limited calls. Attribution must never rest on something a stranger can forge, such as
a key prefix (it is displayed in the dashboard)."""
from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import fakeredis.aioredis
import httpx
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app import tracing
from app.auth.dependencies import get_any_context
from app.middleware.logging import TracingMiddleware
from app.middleware.rate_limit import RateLimitMiddleware
from app.models.auth import ApiKeyContext
from app.routes.sdk import router as sdk_router
from app.tracing import set_key_prefix, set_prompt, start_trace
from tests.fakes import FakeDb

REAL_KEY = "lx_live_abcdef0123456789abcdef0123456789abcdef0123456789abcdef01234567"
OTHER_ORGS_PREFIX_WRONG_SECRET = "lx_live_abcdef01" + "0" * 48  # same 16-char prefix as REAL_KEY, wrong secret


@pytest.fixture(autouse=True)
def _clear_trace():
    tracing._current.set(None)
    yield
    tracing._current.set(None)


@pytest.fixture
def recorded(mocker):
    return mocker.patch("app.services.request_log.record_request", new=AsyncMock())


def traced(app: FastAPI) -> FastAPI:
    app.add_middleware(TracingMiddleware)  # added last = outermost
    return app


def ping_app() -> FastAPI:
    app = FastAPI()

    @app.get("/ping")
    async def ping():
        return {"ok": True}

    return app


# ------------------------------------------------------------------ SDK version
def test_sdk_version_header_is_recorded(recorded):
    TestClient(traced(ping_app())).get("/ping", headers={"x-lexio-sdk-version": "1.1.0"})
    assert recorded.await_args.args[0].sdk_version == "1.1.0"


def test_no_sdk_version_header_means_none(recorded):
    TestClient(traced(ping_app())).get("/ping")
    assert recorded.await_args.args[0].sdk_version is None


@pytest.mark.parametrize("bad", ["has space", "x" * 40, "semi;colon", "<script>"])
def test_malformed_sdk_version_is_dropped(recorded, bad):
    TestClient(traced(ping_app())).get("/ping", headers={"x-lexio-sdk-version": bad})
    assert recorded.await_args.args[0].sdk_version is None


# ----------------------------------------------------------------- prompt slug
def test_set_prompt_accepts_valid_slug():
    start_trace("r")
    set_prompt("greet-v2_final")
    assert tracing.current_trace().prompt_slug == "greet-v2_final"


@pytest.mark.parametrize("junk", ["Bad Slug", "x" * 65, "", None, "-leading", "has/slash", "a;b"])
def test_set_prompt_ignores_junk(junk):
    start_trace("r")
    set_prompt(junk)
    assert tracing.current_trace().prompt_slug is None


def test_set_prompt_without_a_trace_is_a_noop():
    set_prompt("greet")  # must not raise


def _prompt_fetch_db(slug: str):
    db = MagicMock()
    for name in ("schema", "from_", "select", "eq", "in_", "order", "range", "contains", "maybe_single"):
        getattr(db, name).return_value = db
    db.execute.return_value = MagicMock(data={
        "id": "p1", "slug": slug,
        "prompt_versions_with_template": [{"id": "v1", "version_number": 3, "label": "stable", "is_stable": True,
                                           "template_text": "Hello", "variables": {}}],
    }, count=1)
    return db


def test_get_prompts_with_a_slug_records_the_slug(mocker, recorded):
    mocker.patch("app.routes.sdk.prompts._service_client", return_value=_prompt_fetch_db("greet"))
    mocker.patch("app.routes.sdk.prompts._log_invocation")
    app = FastAPI()
    app.include_router(sdk_router)
    app.dependency_overrides[get_any_context] = lambda: ApiKeyContext(org_id="org-a", api_key_id="k1", scopes=["read"])
    r = TestClient(traced(app)).get("/sdk/prompts", params={"slug": "greet"})
    assert r.status_code == 200
    assert recorded.await_args.args[0].prompt_slug == "greet"


def test_get_prompts_records_a_valid_slug_even_when_the_prompt_is_not_found(mocker, recorded):
    db = _prompt_fetch_db("x")
    db.execute.return_value = MagicMock(data=None, count=0)
    mocker.patch("app.routes.sdk.prompts._service_client", return_value=db)
    app = FastAPI()
    app.include_router(sdk_router)
    app.dependency_overrides[get_any_context] = lambda: ApiKeyContext(org_id="org-a", api_key_id="k1", scopes=["read"])
    r = TestClient(traced(app)).get("/sdk/prompts", params={"slug": "missing-one"})
    assert r.status_code == 404
    assert recorded.await_args.args[0].prompt_slug == "missing-one"  # a 404 for a prompt is worth counting per prompt


def test_get_prompts_ignores_a_malformed_slug_query(mocker, recorded):
    db = _prompt_fetch_db("x")
    db.execute.return_value = MagicMock(data=None, count=0)
    mocker.patch("app.routes.sdk.prompts._service_client", return_value=db)
    app = FastAPI()
    app.include_router(sdk_router)
    app.dependency_overrides[get_any_context] = lambda: ApiKeyContext(org_id="org-a", api_key_id="k1", scopes=["read"])
    TestClient(traced(app)).get("/sdk/prompts", params={"slug": "Not A Slug!"})
    assert recorded.await_args.args[0].prompt_slug is None


def test_promote_route_records_the_resolved_slug(mocker, recorded):
    A1 = "aaaaaaaa-0000-0000-0000-000000000001"
    V2 = "cccccccc-0000-0000-0000-000000000002"
    fake = FakeDb({
        "prompts": [{"id": A1, "slug": "greet", "organisation_id": "org-a", "deleted_at": None}],
        "prompt_versions": [{"id": V2, "prompt_id": A1, "version_number": 2}],
        "webhooks": [], "idempotency_keys": [], "promotion_events": [],
    })
    fake.rpc_result = {"changed": True, "already_live": False, "dry_run": False, "prompt_id": A1, "action": "promote",
                       "from": None, "to": {"id": V2, "version_number": 2}, "event_id": "e1"}
    mocker.patch("app.services.promotion._service_client", return_value=fake)
    mocker.patch("app.services.idempotency._service_client", return_value=fake)
    mocker.patch("app.services.promotion.enqueue", new=AsyncMock())
    mocker.patch("app.services.promotion.record_audit_event")
    app = FastAPI()
    app.include_router(sdk_router)
    app.dependency_overrides[get_any_context] = lambda: ApiKeyContext(org_id="org-a", api_key_id="k1", scopes=["promote"])
    # addressed by id: the slug must still be the resolved one, not the id that was sent
    r = TestClient(traced(app)).post(f"/sdk/prompts/{A1}/promote", json={"version_number": 2})
    assert r.status_code == 200
    assert recorded.await_args.args[0].prompt_slug == "greet"


# ------------------------------------------------------------------ key prefix
def test_set_key_prefix_stores_the_first_16_chars_of_an_lx_key():
    start_trace("r")
    set_key_prefix(REAL_KEY)
    assert tracing.current_trace().key_prefix == "lx_live_abcdef01"


@pytest.mark.parametrize("foreign", ["sk-ant-api03-xxxxxxxxxxxx", "AIzaSyD-fake-google-key-123", "short", "lx_short", ""])
def test_set_key_prefix_ignores_values_that_are_not_lexio_keys(foreign):
    start_trace("r")
    set_key_prefix(foreign)
    assert tracing.current_trace().key_prefix is None


def test_set_key_prefix_never_overwrites_an_existing_prefix():
    start_trace("r")
    set_key_prefix(REAL_KEY)
    set_key_prefix("lx_live_99999999" + "0" * 40)
    assert tracing.current_trace().key_prefix == "lx_live_abcdef01"


async def test_resolve_api_key_does_not_record_a_foreign_keys_prefix():
    from app.auth.api_key import resolve_api_key

    start_trace("r")
    sb = MagicMock()
    chain = MagicMock()
    chain.execute.return_value = MagicMock(data=None)
    for name in ("eq", "single", "maybe_single", "is_", "select", "table"):
        getattr(chain, name).return_value = chain
    chain.not_.like.return_value = chain
    sb.schema.return_value = chain
    with pytest.raises(HTTPException):
        await resolve_api_key("sk-ant-api03-pasted-by-mistake-xxxxxxxx", sb)
    assert tracing.current_trace().key_prefix is None


# ------------------------------------------------- 429s: attribution only when verified
def limited_app(limit=2):
    app = FastAPI()

    @app.get("/ping")
    async def ping():
        return {"ok": True}

    app.state.redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    app.add_middleware(RateLimitMiddleware, limit=limit)
    return traced(app)


def client_for(app):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t")


async def hammer(app, key, n, extra_headers=None):
    headers = {"x-api-key": key, **(extra_headers or {})}
    statuses = []
    async with client_for(app) as c:
        for _ in range(n):
            statuses.append((await c.get("/ping", headers=headers)).status_code)
    return statuses


def last_states(recorded, n):
    return [call.args[0] for call in recorded.await_args_list[-n:]]


async def test_a_429_for_a_verified_key_is_attributed_to_its_org(mocker, recorded):
    verify = mocker.patch("app.middleware.rate_limit.resolve_api_key",
                          new=AsyncMock(return_value=ApiKeyContext(org_id="org-a", api_key_id="key-1", scopes=["read"])))
    mocker.patch("app.middleware.rate_limit.get_service_client", return_value=MagicMock())
    statuses = await hammer(limited_app(limit=2), REAL_KEY, 5)
    assert statuses == [200, 200, 429, 429, 429]
    rejected = last_states(recorded, 3)
    assert all(s.status == 429 and s.org_id == "org-a" and s.api_key_id == "key-1" and s.actor_type == "api_key" for s in rejected)
    verify.assert_awaited_once()  # verified once for the window, then served from the cache


async def test_a_429_for_an_unverifiable_credential_is_attributed_to_nobody(mocker, recorded):
    """A stranger who knows org A's displayed key prefix sends a wrong secret with that prefix."""
    verify = mocker.patch("app.middleware.rate_limit.resolve_api_key",
                          new=AsyncMock(side_effect=HTTPException(status_code=401, detail="Invalid API key")))
    mocker.patch("app.middleware.rate_limit.get_service_client", return_value=MagicMock())
    await hammer(limited_app(limit=2), OTHER_ORGS_PREFIX_WRONG_SECRET, 5)
    rejected = last_states(recorded, 3)
    assert all(s.status == 429 and s.org_id is None and s.api_key_id is None for s in rejected)
    verify.assert_awaited_once()  # the "not verifiable" outcome is cached too: no repeated lookups


async def test_a_jwt_credential_is_never_verified_by_the_limiter(mocker, recorded):
    verify = mocker.patch("app.middleware.rate_limit.resolve_api_key", new=AsyncMock())
    app = limited_app(limit=1)
    async with client_for(app) as c:
        for _ in range(3):
            await c.get("/ping", headers={"authorization": "Bearer some.jwt.value"})
    verify.assert_not_awaited()
    assert all(s.org_id is None for s in last_states(recorded, 3))


async def test_when_both_credentials_are_sent_the_limiter_does_not_guess(mocker, recorded):
    verify = mocker.patch("app.middleware.rate_limit.resolve_api_key", new=AsyncMock())
    await hammer(limited_app(limit=1), REAL_KEY, 3, extra_headers={"authorization": "Bearer other.jwt"})
    verify.assert_not_awaited()


async def test_redis_errors_during_attribution_leave_the_429_unattributed_but_intact(mocker, recorded):
    mocker.patch("app.middleware.rate_limit.resolve_api_key",
                 new=AsyncMock(return_value=ApiKeyContext(org_id="org-a", api_key_id="key-1", scopes=["read"])))
    mocker.patch("app.middleware.rate_limit.get_service_client", return_value=MagicMock())
    app = limited_app(limit=1)
    real_get = app.state.redis.get
    app.state.redis.get = AsyncMock(side_effect=ConnectionError("redis down"))  # only the attribution lookup
    statuses = await hammer(app, REAL_KEY, 3)
    app.state.redis.get = real_get
    assert statuses == [200, 429, 429]
    assert all(s.org_id is None for s in last_states(recorded, 2))


async def test_a_burst_of_429s_is_attributed_while_the_first_lookup_is_still_running(mocker, recorded):
    """Rejected requests that arrive before the first verification has finished must still be
    attributed, and still cost only one lookup."""
    import asyncio

    async def slow_verify(*_a, **_k):
        await asyncio.sleep(0.15)
        return ApiKeyContext(org_id="org-a", api_key_id="key-1", scopes=["read"])

    verify = mocker.patch("app.middleware.rate_limit.resolve_api_key", new=AsyncMock(side_effect=slow_verify))
    mocker.patch("app.middleware.rate_limit.get_service_client", return_value=MagicMock())
    app = limited_app(limit=1)
    async with client_for(app) as c:
        await c.get("/ping", headers={"x-api-key": REAL_KEY})  # uses the one allowed request
        results = await asyncio.gather(*[c.get("/ping", headers={"x-api-key": REAL_KEY}) for _ in range(6)])
    assert all(r.status_code == 429 for r in results)
    rejected = last_states(recorded, 6)
    assert all(s.org_id == "org-a" and s.api_key_id == "key-1" for s in rejected)
    assert verify.await_count == 1


async def test_a_lookup_slower_than_half_a_second_still_attributes_the_burst(mocker, recorded):
    import asyncio

    async def slow_verify(*_a, **_k):
        await asyncio.sleep(0.8)  # a slow Supabase or Vault round trip
        return ApiKeyContext(org_id="org-a", api_key_id="key-1", scopes=["read"])

    mocker.patch("app.middleware.rate_limit.resolve_api_key", new=AsyncMock(side_effect=slow_verify))
    mocker.patch("app.middleware.rate_limit.get_service_client", return_value=MagicMock())
    app = limited_app(limit=1)
    async with client_for(app) as c:
        await c.get("/ping", headers={"x-api-key": REAL_KEY})
        results = await asyncio.gather(*[c.get("/ping", headers={"x-api-key": REAL_KEY}) for _ in range(4)])
    assert all(r.status_code == 429 for r in results)
    assert all(s.org_id == "org-a" for s in last_states(recorded, 4))


async def test_a_revoked_key_is_not_attributed_from_the_cache(mocker, recorded):
    """Revoking a key must stop attribution at once, not after the 120 s cache period."""
    from app.middleware.rate_limit import mark_key_revoked

    mocker.patch("app.middleware.rate_limit.resolve_api_key",
                 new=AsyncMock(return_value=ApiKeyContext(org_id="org-a", api_key_id="key-1", scopes=["read"])))
    mocker.patch("app.middleware.rate_limit.get_service_client", return_value=MagicMock())
    app = limited_app(limit=1)
    await hammer(app, REAL_KEY, 3)  # verified and cached
    assert last_states(recorded, 1)[0].org_id == "org-a"
    await mark_key_revoked(app, "key-1")
    async with client_for(app) as c:
        r = await c.get("/ping", headers={"x-api-key": REAL_KEY})
    assert r.status_code == 429
    state = last_states(recorded, 1)[0]
    assert state.org_id is None and state.api_key_id is None


async def test_mark_key_revoked_never_raises_without_redis():
    from app.middleware.rate_limit import mark_key_revoked

    app = FastAPI()
    await mark_key_revoked(app, "key-1")  # no app.state.redis
    app.state.redis = AsyncMock()
    app.state.redis.set.side_effect = ConnectionError("down")
    await mark_key_revoked(app, "key-1")


async def test_429s_after_the_cached_outcome_expires_are_attributed_again(mocker, recorded):
    verify = mocker.patch("app.middleware.rate_limit.resolve_api_key",
                          new=AsyncMock(return_value=ApiKeyContext(org_id="org-a", api_key_id="key-1", scopes=["read"])))
    mocker.patch("app.middleware.rate_limit.get_service_client", return_value=MagicMock())
    app = limited_app(limit=1)
    await hammer(app, REAL_KEY, 3)
    async for k in app.state.redis.scan_iter(match="*keyorg*"):
        await app.state.redis.delete(k)  # the cached outcome expired mid-window
    async with client_for(app) as c:
        r = await c.get("/ping", headers={"x-api-key": REAL_KEY})
    assert r.status_code == 429
    assert last_states(recorded, 1)[0].org_id == "org-a"
    assert verify.await_count == 2


async def test_attribution_is_scoped_to_the_exact_credential(mocker, recorded):
    """A verified key's cache entry must not attribute a different credential's 429."""
    mocker.patch("app.middleware.rate_limit.resolve_api_key",
                 new=AsyncMock(side_effect=[
                     ApiKeyContext(org_id="org-a", api_key_id="key-1", scopes=["read"]),
                     HTTPException(status_code=401, detail="Invalid API key"),
                 ]))
    mocker.patch("app.middleware.rate_limit.get_service_client", return_value=MagicMock())
    app = limited_app(limit=1)
    await hammer(app, REAL_KEY, 3)
    await hammer(app, OTHER_ORGS_PREFIX_WRONG_SECRET, 3)
    imposter = last_states(recorded, 2)  # the imposter's rejected requests
    assert all(s.status == 429 and s.org_id is None for s in imposter)
