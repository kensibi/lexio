"""promote / rollback / list_promotions on the sync and async clients, and the CLI commands."""
from __future__ import annotations

import json
import re

import httpx
import pytest
import respx
from click.testing import CliRunner

from lexio.cli import cli
from lexio.client import AsyncLexioClient, LexioClient
from lexio.errors import LexioConflictError, LexioEntitlementError, LexioError, LexioPromptNotFoundError
from lexio.models import PromotionEvent, PromotionResult, VersionRef

BASE = "https://api.lexio.studio"
PROMOTE = f"{BASE}/sdk/prompts/greet/promote"
ROLLBACK = f"{BASE}/sdk/prompts/greet/rollback"
RESULT = {
    "changed": True, "already_live": False, "dry_run": False, "prompt_id": "p1", "slug": "greet",
    "action": "promote", "from": {"id": "v1", "version_number": 1}, "to": {"id": "v2", "version_number": 2},
    "event_id": "evt-1", "request_id": "req-1",
}
KEY_RE = re.compile(r"^[A-Za-z0-9_.:-]{8,128}$")


@pytest.fixture
def client():
    with LexioClient(api_key="lx_test") as c:
        yield c


def sent_body(route, n=0):
    return json.loads(route.calls[n].request.content)


# ------------------------------------------------------------------ sync client
@respx.mock
def test_promote_posts_version_guard_and_generated_idempotency_key(client):
    route = respx.post(PROMOTE).mock(return_value=httpx.Response(200, json=RESULT))
    out = client.promote("greet", version=2, expect_current_version=1)

    req = route.calls[0].request
    assert sent_body(route) == {"version_number": 2, "expected_current_version": 1, "dry_run": False}
    assert KEY_RE.match(req.headers["Idempotency-Key"])
    assert req.headers["x-api-key"] == "lx_test"
    assert out == PromotionResult(
        prompt_id="p1", slug="greet", action="promote", changed=True, already_live=False, dry_run=False,
        from_version=VersionRef(id="v1", version_number=1), to_version=VersionRef(id="v2", version_number=2),
        event_id="evt-1", request_id="req-1",
    )


@respx.mock
def test_promote_uses_the_callers_idempotency_key(client):
    route = respx.post(PROMOTE).mock(return_value=httpx.Response(200, json=RESULT))
    client.promote("greet", version=2, idempotency_key="ci-run-42")
    assert route.calls[0].request.headers["Idempotency-Key"] == "ci-run-42"


@respx.mock
def test_promote_dry_run_omits_the_guard_when_not_given(client):
    route = respx.post(PROMOTE).mock(return_value=httpx.Response(200, json={**RESULT, "changed": False, "dry_run": True, "event_id": None}))
    out = client.promote("greet", version=2, dry_run=True)
    assert sent_body(route) == {"version_number": 2, "dry_run": True}
    assert out.dry_run is True and out.event_id is None


@respx.mock
def test_first_promotion_has_no_previous_version(client):
    respx.post(PROMOTE).mock(return_value=httpx.Response(200, json={**RESULT, "from": None}))
    assert client.promote("greet", version=1).from_version is None


@respx.mock
def test_slug_is_url_encoded(client):
    route = respx.post(f"{BASE}/sdk/prompts/we%20ird%2Fslug/promote").mock(return_value=httpx.Response(200, json=RESULT))
    client.promote("we ird/slug", version=2)
    assert route.called


@respx.mock
def test_sdk_retry_after_a_server_error_reuses_the_same_idempotency_key(client, monkeypatch):
    monkeypatch.setattr("lexio.retry.time.sleep", lambda _s: None)
    route = respx.post(PROMOTE).mock(side_effect=[httpx.Response(503), httpx.Response(200, json=RESULT)])
    client.promote("greet", version=2)
    assert route.call_count == 2
    keys = {c.request.headers["Idempotency-Key"] for c in route.calls}
    assert len(keys) == 1


@respx.mock
def test_stale_expectation_is_a_conflict_with_the_live_version_and_is_not_retried(client):
    route = respx.post(PROMOTE).mock(return_value=httpx.Response(409, json={"error": "stale_expected_version", "current_version": 3}))
    with pytest.raises(LexioConflictError) as e:
        client.promote("greet", version=2, expect_current_version=1)
    assert e.value.code == "stale_expected_version" and e.value.current_version == 3 and e.value.status == 409
    assert route.call_count == 1


@respx.mock
def test_rollback_without_a_target_is_a_conflict_without_a_current_version(client):
    respx.post(ROLLBACK).mock(return_value=httpx.Response(409, json={"error": "no_rollback_target"}))
    with pytest.raises(LexioConflictError) as e:
        client.rollback("greet")
    assert e.value.code == "no_rollback_target" and e.value.current_version is None


@respx.mock
def test_rollback_sends_only_what_was_asked_for(client):
    route = respx.post(ROLLBACK).mock(return_value=httpx.Response(200, json={**RESULT, "action": "rollback"}))
    client.rollback("greet")
    assert sent_body(route, 0) == {"dry_run": False}
    client.rollback("greet", to_version=1, expect_current_version=2, dry_run=True)
    assert sent_body(route, 1) == {"to_version": 1, "expected_current_version": 2, "dry_run": True}


@respx.mock
def test_missing_promote_scope_surfaces_the_server_reason(client):
    respx.post(PROMOTE).mock(return_value=httpx.Response(403, json={"error": "missing_promote_scope"}))
    with pytest.raises(LexioEntitlementError, match="missing_promote_scope"):
        client.promote("greet", version=2)


@respx.mock
def test_unknown_prompt_is_not_found(client):
    respx.post(PROMOTE).mock(return_value=httpx.Response(404, json={"error": "prompt_not_found"}))
    with pytest.raises(LexioPromptNotFoundError):
        client.promote("greet", version=2)


@respx.mock
def test_list_promotions_maps_rows_and_sends_the_limit(client):
    route = respx.get(f"{BASE}/sdk/prompts/greet/promotions").mock(return_value=httpx.Response(200, json={"data": [{
        "id": "e2", "kind": "rollback", "from_version_number": 2, "to_version_number": 1, "actor_type": "user",
        "actor_id": "u1", "api_key_id": None, "request_id": "r2", "created_at": "2026-11-30T10:00:00Z",
    }]}))
    rows = client.list_promotions("greet", limit=10)
    assert route.calls[0].request.url.params["limit"] == "10"
    assert rows == [PromotionEvent(
        id="e2", kind="rollback", from_version=2, to_version=1, actor_type="user", actor_id="u1",
        api_key_id=None, request_id="r2", created_at="2026-11-30T10:00:00Z",
    )]


# ----------------------------------------------------------------- async client
@respx.mock
async def test_async_promote_and_conflict():
    route = respx.post(PROMOTE).mock(side_effect=[
        httpx.Response(200, json=RESULT),
        httpx.Response(409, json={"error": "stale_expected_version", "current_version": 4}),
    ])
    async with AsyncLexioClient(api_key="lx_test") as c:
        out = await c.promote("greet", version=2, expect_current_version=1)
        assert out.to_version.version_number == 2
        assert KEY_RE.match(route.calls[0].request.headers["Idempotency-Key"])
        with pytest.raises(LexioConflictError) as e:
            await c.promote("greet", version=2, expect_current_version=1, idempotency_key="other")
        assert e.value.current_version == 4


@respx.mock
async def test_async_concurrent_promotions_differing_only_by_key_are_not_merged():
    import asyncio

    route = respx.post(PROMOTE).mock(return_value=httpx.Response(200, json=RESULT))
    async with AsyncLexioClient(api_key="lx_test") as c:
        await asyncio.gather(
            c.promote("greet", version=2, idempotency_key="a"),
            c.promote("greet", version=2, idempotency_key="b"),
        )
    assert route.call_count == 2


@respx.mock
async def test_async_rollback_and_history():
    respx.post(ROLLBACK).mock(return_value=httpx.Response(200, json={**RESULT, "action": "rollback"}))
    respx.get(f"{BASE}/sdk/prompts/greet/promotions").mock(return_value=httpx.Response(200, json={"data": []}))
    async with AsyncLexioClient(api_key="lx_test") as c:
        assert (await c.rollback("greet", to_version=1)).action == "rollback"
        assert await c.list_promotions("greet") == []


# -------------------------------------------------------------------------- CLI
@pytest.fixture
def cli_env(monkeypatch):
    monkeypatch.setenv("LEXIO_API_KEY", "lx_test")
    monkeypatch.setenv("LEXIO_BASE_URL", BASE)
    monkeypatch.setenv("HOME", "/nonexistent")


def run(*args):
    return CliRunner().invoke(cli, list(args))


@respx.mock
def test_cli_promote_success(cli_env):
    route = respx.post(PROMOTE).mock(return_value=httpx.Response(200, json=RESULT))
    r = run("promote", "greet", "--version", "2", "--expect", "1")
    assert r.exit_code == 0, r.output
    assert "v1 -> v2" in r.output and "req-1" in r.output
    assert sent_body(route) == {"version_number": 2, "expected_current_version": 1, "dry_run": False}
    assert route.calls[0].request.headers["Idempotency-Key"]


@respx.mock
def test_cli_promote_dry_run(cli_env):
    route = respx.post(PROMOTE).mock(return_value=httpx.Response(200, json={**RESULT, "changed": False, "dry_run": True, "event_id": None}))
    r = run("promote", "greet", "--version", "2", "--dry-run")
    assert r.exit_code == 0, r.output
    assert sent_body(route)["dry_run"] is True
    assert "dry run" in r.output.lower()


@respx.mock
def test_cli_promote_already_live_is_success(cli_env):
    respx.post(PROMOTE).mock(return_value=httpx.Response(200, json={**RESULT, "changed": False, "already_live": True, "event_id": None}))
    r = run("promote", "greet", "--version", "2")
    assert r.exit_code == 0, r.output
    assert "already live" in r.output.lower()


@respx.mock
def test_cli_promote_stale_expectation_exits_3_and_names_the_live_version(cli_env):
    respx.post(PROMOTE).mock(return_value=httpx.Response(409, json={"error": "stale_expected_version", "current_version": 3}))
    r = run("promote", "greet", "--version", "2", "--expect", "1")
    assert r.exit_code == 3
    assert "stale_expected_version" in r.output and "3" in r.output


@respx.mock
def test_cli_promote_requires_version_and_sends_nothing(cli_env):
    route = respx.post(PROMOTE).mock(return_value=httpx.Response(200, json=RESULT))
    r = run("promote", "greet")
    assert r.exit_code == 2
    assert "--version" in r.output
    assert route.call_count == 0


@respx.mock
def test_cli_rollback_no_target_exits_3(cli_env):
    respx.post(ROLLBACK).mock(return_value=httpx.Response(409, json={"error": "no_rollback_target"}))
    r = run("rollback", "greet")
    assert r.exit_code == 3 and "no_rollback_target" in r.output


@respx.mock
def test_cli_rollback_sends_target_and_guard(cli_env):
    route = respx.post(ROLLBACK).mock(return_value=httpx.Response(200, json={**RESULT, "action": "rollback"}))
    r = run("rollback", "greet", "--to", "1", "--expect", "2")
    assert r.exit_code == 0, r.output
    assert sent_body(route) == {"to_version": 1, "expected_current_version": 2, "dry_run": False}


@respx.mock
def test_cli_other_failures_exit_1_without_a_traceback(cli_env):
    respx.post(PROMOTE).mock(return_value=httpx.Response(403, json={"error": "missing_promote_scope"}))
    r = run("promote", "greet", "--version", "2")
    assert r.exit_code == 1
    assert "missing_promote_scope" in r.output
    assert "Traceback" not in r.output


def test_lexio_conflict_error_is_a_lexio_error():
    assert issubclass(LexioConflictError, LexioError)
