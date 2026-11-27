"""Tests for SDK run-tests route."""
from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.models.auth import ApiKeyContext
from app.routes.sdk import router as sdk_router

app = FastAPI()
app.include_router(sdk_router)

MOCK_CTX = ApiKeyContext(org_id="org-1", api_key_id="key-1", scopes=["read"])


def _mock_db_chain(data=None):
    mock = MagicMock()
    exec_r = MagicMock()
    exec_r.data = data
    mock.schema.return_value = mock
    mock.from_.return_value = mock
    mock.select.return_value = mock
    mock.eq.return_value = mock
    mock.in_.return_value = mock
    mock.is_.return_value = mock
    mock.limit.return_value = mock
    mock.order.return_value = mock
    mock.insert.return_value = mock
    mock.update.return_value = mock
    mock.upsert.return_value = mock
    mock.delete.return_value = mock
    mock.single.return_value = mock
    mock.maybe_single.return_value = mock
    mock.rpc.return_value = mock
    mock.execute.return_value = exec_r
    return mock


def test_run_tests_prompt_not_found():
    from app.auth.dependencies import get_any_context

    mock_db = _mock_db_chain(data=None)
    # _resolve_prompt_version returns empty list -> None
    mock_db.execute.return_value.data = []

    app.dependency_overrides[get_any_context] = lambda: MOCK_CTX
    with patch("app.routes.sdk.tests._service_client", return_value=mock_db):
        app.state.redis = None
        client = TestClient(app, raise_server_exceptions=False)
        resp = client.post("/sdk/tests", json={
            "prompts": [{"slug": "no-such-prompt"}],
            "models": ["gpt-4"],
        })

    app.dependency_overrides.clear()
    assert resp.status_code == 404


def test_run_tests_missing_template_variable():
    from app.auth.dependencies import get_any_context

    pv_row = {
        "id": "pv-1",
        "version_number": 1,
        "system_prompt": None,
        "template_text": "Hello {{name}}",
        "template_variables": ["name"],
        "prompts": {"id": "p-1", "slug": "my-prompt", "organisation_id": "org-1"},
    }
    mock_db = _mock_db_chain(data=[pv_row])

    app.dependency_overrides[get_any_context] = lambda: MOCK_CTX
    with patch("app.routes.sdk.tests._service_client", return_value=mock_db):
        app.state.redis = None
        client = TestClient(app, raise_server_exceptions=False)
        resp = client.post("/sdk/tests", json={
            "prompts": [{"slug": "my-prompt", "variables": {}}],
            "models": ["gpt-4"],
        })

    app.dependency_overrides.clear()
    assert resp.status_code == 422


def test_run_tests_async_enqueues_job():
    from app.auth.dependencies import get_any_context

    pv_row = {
        "id": "pv-1",
        "version_number": 1,
        "system_prompt": None,
        "user_prompt_template": "Say hello",
        "template_variables": [],
        "prompts": {"id": "p-1", "slug": "my-prompt", "organisation_id": "org-1"},
    }
    mock_db = _mock_db_chain(data=[pv_row])
    # model configs call returns empty (second execute call)
    call_counts = [0]
    pv_exec = MagicMock()
    pv_exec.data = [pv_row]
    mc_exec = MagicMock()
    mc_exec.data = [{"model_id": "gpt-4", "provider": "openai", "invocation_url": "https://api.openai.com/v1/chat/completions", "input_cost_per_1k": 0.01, "output_cost_per_1k": 0.03}]
    insert_exec = MagicMock()
    insert_exec.data = [{"id": "run-1"}]

    def side_effect():
        call_counts[0] += 1
        if call_counts[0] == 1:
            return pv_exec
        if call_counts[0] == 2:
            return mc_exec
        return insert_exec

    mock_db.execute.side_effect = side_effect

    app.dependency_overrides[get_any_context] = lambda: MOCK_CTX
    with patch("app.routes.sdk.tests._service_client", return_value=mock_db), \
         patch("app.routes.sdk.tests._enqueue_job", new_callable=AsyncMock) as mock_enqueue:
        app.state.redis = None
        client = TestClient(app)
        resp = client.post("/sdk/tests", json={
            "prompts": [{"slug": "my-prompt"}],
            "models": ["gpt-4"],
            "async_": True,
        })

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "queued"
    assert "run_id" in body
    mock_enqueue.assert_called_once()


def test_run_tests_sync_invokes_model():
    from app.auth.dependencies import get_any_context

    pv_row = {
        "id": "pv-1",
        "version_number": 1,
        "system_prompt": "You are helpful",
        "user_prompt_template": "Say hello",
        "template_variables": [],
        "prompts": {"id": "p-1", "slug": "my-prompt", "organisation_id": "org-1"},
    }
    model_cfg = {
        "model_id": "gpt-4",
        "provider": "openai",
        "invocation_url": "https://api.openai.com/v1/chat/completions",
        "input_cost_per_1k": 0.01,
        "output_cost_per_1k": 0.03,
    }

    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.in_.return_value = mock_db
    mock_db.is_.return_value = mock_db
    mock_db.limit.return_value = mock_db
    mock_db.order.return_value = mock_db
    mock_db.insert.return_value = mock_db
    mock_db.update.return_value = mock_db
    mock_db.upsert.return_value = mock_db
    mock_db.rpc.return_value = mock_db

    pv_exec = MagicMock(); pv_exec.data = [pv_row]
    mc_exec = MagicMock(); mc_exec.data = [model_cfg]
    run_ins = MagicMock(); run_ins.data = [{"id": "run-1"}]
    cmp_ins = MagicMock(); cmp_ins.data = [{"id": "cmp-1"}]
    res_ins = MagicMock(); res_ins.data = [{"id": "res-1"}]
    upd = MagicMock(); upd.data = None
    upsert_exec = MagicMock(); upsert_exec.data = None
    byok_exec = MagicMock(); byok_exec.data = []

    calls = [0]
    seq = [pv_exec, mc_exec, run_ins, cmp_ins, upd, byok_exec, res_ins, upsert_exec, upd]

    def side_eff():
        i = calls[0]
        calls[0] += 1
        return seq[i] if i < len(seq) else MagicMock()

    mock_db.execute.side_effect = side_eff

    invoke_result = {
        "output_text": "Hello!",
        "input_tokens": 10,
        "output_tokens": 5,
        "latency_ms": 200,
    }

    app.dependency_overrides[get_any_context] = lambda: MOCK_CTX
    with patch("app.routes.sdk.tests._service_client", return_value=mock_db), \
         patch("app.routes.sdk.tests._invoke_model", new_callable=AsyncMock, return_value=invoke_result):
        app.state.redis = None
        client = TestClient(app)
        resp = client.post("/sdk/tests", json={
            "prompts": [{"slug": "my-prompt"}],
            "models": ["gpt-4"],
        })

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "complete"
    assert body["comparisons"][0]["results"][0]["output"] == "Hello!"


def _post_with_redis(redis):
    from app.auth.dependencies import get_any_context

    mock_db = _mock_db_chain(data=None)
    mock_db.execute.return_value.data = []
    app.dependency_overrides[get_any_context] = lambda: MOCK_CTX
    try:
        with patch("app.routes.sdk.tests._service_client", return_value=mock_db):
            app.state.redis = redis
            client = TestClient(app, raise_server_exceptions=False)
            return client.post("/sdk/tests", json={
                "prompts": [{"slug": "no-such-prompt"}],
                "models": ["gpt-4"],
            })
    finally:
        app.dependency_overrides.clear()
        app.state.redis = None


def test_run_tests_quota_redis_down_fails_open():
    import redis.exceptions as rexc

    r = MagicMock()
    r.get = AsyncMock(side_effect=rexc.ConnectionError("down"))
    resp = _post_with_redis(r)
    assert resp.status_code == 404  # proceeded past quota check; no 500


def test_run_tests_quota_exhausted_returns_429():
    r = MagicMock()
    r.get = AsyncMock(return_value="0")
    resp = _post_with_redis(r)
    assert resp.status_code == 429
    assert resp.json() == {"detail": "Rate limit exceeded"}
