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


# ---------------------------------------------------------------------------
# Inline BYOK keys are rejected on asynchronous runs (#115)
# ---------------------------------------------------------------------------
ASYNC_BYOK_DETAIL = (
    "Inline BYOK keys (byok_keys) cannot be used for asynchronous runs. "
    "Omit byok_keys for this run to use the provider key saved in the dashboard (Settings → Provider Keys), "
    "or keep the run to at most 4 prompt × model invocations so it runs synchronously."
)
SECRET = "sk-inline-secret-value"


def _byok_db(providers: dict[str, str]):
    """Mock db: prompt lookup, model configs for `providers` (model_id -> provider)."""
    pv_row = {
        "id": "pv-1",
        "version_number": 1,
        "system_prompt": None,
        "template_text": "Say hello",
        "prompts": {"id": "p-1", "slug": "my-prompt", "organisation_id": "org-1"},
    }
    cfgs = [
        {"model_id": m, "provider": p, "invocation_url": "https://x/v1", "input_cost_per_1k": 0.01,
         "output_cost_per_1k": 0.03}
        for m, p in providers.items()
    ]
    db = MagicMock()
    for name in ("schema", "from_", "select", "eq", "in_", "is_", "limit", "order",
                 "insert", "update", "upsert", "rpc"):
        getattr(db, name).return_value = db
    state = {"n": 0}

    def execute():
        state["n"] += 1
        r = MagicMock()
        if state["n"] == 1:
            r.data = [pv_row]
        elif state["n"] == 2:
            r.data = cfgs
        else:
            r.data = []
        return r

    db.execute.side_effect = execute
    return db


def _post_byok(db, payload, invoke=None):
    from app.auth.dependencies import get_any_context

    app.dependency_overrides[get_any_context] = lambda: MOCK_CTX
    try:
        with patch("app.routes.sdk.tests._service_client", return_value=db), \
             patch("app.routes.sdk.tests._enqueue_job", new_callable=AsyncMock) as enq, \
             patch("app.routes.sdk.tests._invoke_model", new_callable=AsyncMock,
                   return_value={"output_text": "hi", "input_tokens": 1, "output_tokens": 1,
                                 "latency_ms": 1}) as inv:
            app.state.redis = None
            resp = TestClient(app, raise_server_exceptions=False).post("/sdk/tests", json=payload)
            return resp, enq, inv
    finally:
        app.dependency_overrides.clear()


def _no_writes(db):
    db.insert.assert_not_called()


def test_run_tests_async_with_matching_inline_key_rejected():
    db = _byok_db({"gpt-4": "openai"})
    # The SDK's wire key "async" is currently not mapped by RunTestsBody (pre-existing, tracked separately).
    resp, enq, _ = _post_byok(db, {
        "prompts": [{"slug": "my-prompt"}], "models": ["gpt-4"], "async_": True,
        "byok_keys": {"openai": SECRET},
    })
    assert resp.status_code == 400
    assert resp.json() == {"detail": ASYNC_BYOK_DETAIL}
    assert SECRET not in resp.text
    _no_writes(db)
    enq.assert_not_called()


def test_run_tests_implicit_async_with_matching_inline_key_rejected():
    db = _byok_db({"gpt-4": "openai"})
    # 5 prompt refs x 1 model = 5 invocations -> implicit async
    db_prompts = [{"slug": "my-prompt"}] * 5
    resp, enq, _ = _post_byok(_multi(db), {
        "prompts": db_prompts, "models": ["gpt-4"], "async": False,
        "byok_keys": {"openai": SECRET},
    })
    assert resp.status_code == 400
    assert resp.json() == {"detail": ASYNC_BYOK_DETAIL}
    enq.assert_not_called()


def _multi(db):
    """Make every prompt lookup succeed, then model configs, for a 5-prompt run."""
    pv_row = {
        "id": "pv-1", "version_number": 1, "system_prompt": None, "template_text": "Say hello",
        "prompts": {"id": "p-1", "slug": "my-prompt", "organisation_id": "org-1"},
    }
    cfg = {"model_id": "gpt-4", "provider": "openai", "invocation_url": "https://x/v1",
           "input_cost_per_1k": 0.01, "output_cost_per_1k": 0.03}
    state = {"n": 0}

    def execute():
        state["n"] += 1
        r = MagicMock()
        r.data = [pv_row] if state["n"] <= 5 else ([cfg] if state["n"] == 6 else [])
        return r

    db.execute.side_effect = execute
    return db


def test_run_tests_async_with_unrelated_inline_key_proceeds():
    db = _byok_db({"gpt-4": "openai"})
    resp, enq, _ = _post_byok(db, {
        "prompts": [{"slug": "my-prompt"}], "models": ["gpt-4"], "async_": True,
        "byok_keys": {"anthropic": SECRET},
    })
    assert resp.status_code == 200
    assert resp.json()["status"] == "queued"
    enq.assert_called_once()


def test_run_tests_sync_with_inline_key_unchanged():
    db = _byok_db({"gpt-4": "openai"})
    resp, enq, inv = _post_byok(db, {
        "prompts": [{"slug": "my-prompt"}], "models": ["gpt-4"],
        "byok_keys": {"openai": SECRET},
    })
    assert resp.status_code == 200
    assert resp.json()["status"] == "complete"
    inv.assert_called_once()
    assert inv.call_args.args[2] == SECRET


def test_run_tests_async_inline_key_provider_case_insensitive():
    db = _byok_db({"gpt-4": "openai"})
    resp, enq, _ = _post_byok(db, {
        "prompts": [{"slug": "my-prompt"}], "models": ["gpt-4"], "async_": True,
        "byok_keys": {"OpenAI": SECRET},
    })
    assert resp.status_code == 400
    assert resp.json() == {"detail": ASYNC_BYOK_DETAIL}
    _no_writes(db)
    enq.assert_not_called()


def test_run_tests_validation_error_does_not_echo_byok_keys():
    from app.auth.dependencies import get_any_context
    from app.main import app as real_app

    real_app.dependency_overrides[get_any_context] = lambda: MOCK_CTX
    try:
        resp = TestClient(real_app, raise_server_exceptions=False).post(
            "/sdk/tests", json={"models": ["m"], "byok_keys": {"openai": "sk-SECRET1"}}
        )
    finally:
        real_app.dependency_overrides.clear()
    assert resp.status_code == 422
    assert "sk-SECRET" not in resp.text
    detail = resp.json()["detail"]
    assert detail and all("loc" in d and "msg" in d for d in detail)


def test_run_tests_sync_inline_key_provider_case_insensitive():
    db = _byok_db({"gpt-4": "openai"})
    resp, enq, inv = _post_byok(db, {
        "prompts": [{"slug": "my-prompt"}], "models": ["gpt-4"], "byok_keys": {"OpenAI": SECRET},
    })
    assert resp.status_code == 200, resp.text
    inv.assert_called()
    assert SECRET in (list(inv.call_args.args) + list(inv.call_args.kwargs.values()))
