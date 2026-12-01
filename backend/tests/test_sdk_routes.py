"""SDK route tests."""
from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.models.auth import ApiKeyContext, UserContext
from app.routes.sdk import router as sdk_router

app = FastAPI()
app.include_router(sdk_router)

MOCK_API_CTX = ApiKeyContext(org_id="org-1", api_key_id="key-1", scopes=["read"])
MOCK_USER_CTX = UserContext(user_id="user-1", org_id="org-1", role="member", jwt_token="tok")


def _mock_supabase_chain(data, count=None):
    """Return a mock that chains .schema().from_().select()...execute() and returns data."""
    mock = MagicMock()
    execute_result = MagicMock()
    execute_result.data = data
    execute_result.count = count
    # Every chained call returns the same mock, execute() returns the result
    mock.schema.return_value = mock
    mock.from_.return_value = mock
    mock.select.return_value = mock
    mock.eq.return_value = mock
    mock.order.return_value = mock
    mock.range.return_value = mock
    mock.contains.return_value = mock
    mock.gte.return_value = mock
    mock.single.return_value = mock
    mock.maybe_single.return_value = mock
    mock.execute.return_value = execute_result
    return mock


def override_api_key_ctx():
    return MOCK_API_CTX


def override_user_ctx():
    return MOCK_USER_CTX


def override_any_ctx():
    return MOCK_API_CTX


# ---------------------------------------------------------------------------
# test_list_prompts_with_api_key
# ---------------------------------------------------------------------------
def test_list_prompts_with_api_key():
    from app.auth.dependencies import get_any_context

    prompts_data = [
        {
            "id": "p1", "slug": "my-prompt", "name": "My Prompt",
            "description": None, "tags": [], "created_at": "2024-01-01",
            "prompt_versions": [{"id": "v1", "version_number": 1, "label": None, "is_stable": True}],
        }
    ]
    mock_db = _mock_supabase_chain(prompts_data, count=1)

    app.dependency_overrides[get_any_context] = override_any_ctx
    with patch("app.routes.sdk.prompts._service_client", return_value=mock_db):
        client = TestClient(app)
        resp = client.get("/sdk/prompts", headers={"x-api-key": "lx_live_abc"})

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    body = resp.json()
    assert "data" in body
    assert body["data"][0]["slug"] == "my-prompt"


# ---------------------------------------------------------------------------
# test_list_prompts_response_key_is_data (SDK contract fix)
# ---------------------------------------------------------------------------
def test_list_prompts_response_key_is_data():
    from app.auth.dependencies import get_any_context

    mock_db = _mock_supabase_chain([], count=0)

    app.dependency_overrides[get_any_context] = override_any_ctx
    with patch("app.routes.sdk.prompts._service_client", return_value=mock_db):
        client = TestClient(app)
        resp = client.get("/sdk/prompts")

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    body = resp.json()
    assert "data" in body
    assert "prompts" not in body


# ---------------------------------------------------------------------------
# test_list_comparisons_pagination
# ---------------------------------------------------------------------------
def test_list_comparisons_pagination():
    from app.auth.dependencies import get_any_context

    mock_db = _mock_supabase_chain([], count=0)

    app.dependency_overrides[get_any_context] = override_any_ctx
    with patch("app.routes.sdk.comparisons._service_client", return_value=mock_db):
        client = TestClient(app)
        resp = client.get("/sdk/comparisons?page=2&page_size=5")

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    body = resp.json()
    assert body["page"] == 2
    assert body["page_size"] == 5


# ---------------------------------------------------------------------------
# test_get_comparison_result_pending
# ---------------------------------------------------------------------------
def test_get_comparison_result_pending():
    from app.auth.dependencies import get_any_context

    comparison = {
        "id": "cmp-1",
        "organisation_id": "org-1",
        "status": "pending",
        "model_ids": ["gpt-4"],
        "created_at": "2024-01-01",
        "completed_at": None,
    }
    mock_db = _mock_supabase_chain(comparison)

    app.dependency_overrides[get_any_context] = override_any_ctx
    with patch("app.routes.sdk.comparisons._service_client", return_value=mock_db):
        client = TestClient(app)
        resp = client.get("/sdk/comparisons/cmp-1/result")

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "pending"
    assert body["results"] == []


# ---------------------------------------------------------------------------
# test_quotas_returns_usage
# ---------------------------------------------------------------------------
def test_quotas_returns_usage():
    from app.auth.dependencies import get_any_context

    org_data = {"plan": "free", "monthly_token_limit": 500000}
    usage_data = [
        {"input_tokens": 100, "output_tokens": 200},
        {"input_tokens": 50, "output_tokens": 150},
    ]

    # Need two different execute results
    mock_db = MagicMock()
    org_exec = MagicMock()
    org_exec.data = org_data
    usage_exec = MagicMock()
    usage_exec.data = usage_data

    call_count = [0]

    def execute_side_effect():
        call_count[0] += 1
        if call_count[0] == 1:
            return org_exec
        return usage_exec

    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.single.return_value = mock_db
    mock_db.gte.return_value = mock_db
    mock_db.execute.side_effect = execute_side_effect

    app.dependency_overrides[get_any_context] = override_any_ctx
    with patch("app.routes.sdk.quotas._service_client", return_value=mock_db):
        client = TestClient(app)
        resp = client.get("/sdk/quotas")

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    body = resp.json()
    assert "used_tokens" in body
    assert body["used_tokens"] == 500  # 100+200+50+150
    assert body["limit_tokens"] == 500000


def _run_quotas_with_org(org_data, usage_data=None):
    from app.auth.dependencies import get_any_context

    usage_data = usage_data if usage_data is not None else []

    mock_db = MagicMock()
    org_exec = MagicMock()
    org_exec.data = org_data
    usage_exec = MagicMock()
    usage_exec.data = usage_data

    call_count = [0]

    def execute_side_effect():
        call_count[0] += 1
        if call_count[0] == 1:
            return org_exec
        return usage_exec

    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.single.return_value = mock_db
    mock_db.gte.return_value = mock_db
    mock_db.execute.side_effect = execute_side_effect

    app.dependency_overrides[get_any_context] = override_any_ctx
    with patch("app.routes.sdk.quotas._service_client", return_value=mock_db):
        client = TestClient(app)
        resp = client.get("/sdk/quotas")

    app.dependency_overrides.clear()
    return resp


def test_quotas_reflects_byok_enabled_column():
    org_data = {"plan": "free", "monthly_token_limit": 500000, "byok_enabled": True}
    resp = _run_quotas_with_org(org_data)
    assert resp.status_code == 200
    body = resp.json()
    assert body["byok_enabled"] is True

    org_data_false = {"plan": "free", "monthly_token_limit": 500000, "byok_enabled": False}
    resp2 = _run_quotas_with_org(org_data_false)
    assert resp2.status_code == 200
    assert resp2.json()["byok_enabled"] is False


@pytest.mark.parametrize(
    "plan,expected_concurrency",
    [
        ("free", 2),
        ("pro", 10),
        ("team", 50),
        ("enterprise", 200),
    ],
)
def test_quotas_concurrent_comparisons_allowed_varies_by_plan(plan, expected_concurrency):
    org_data = {"plan": plan, "monthly_token_limit": 500000, "byok_enabled": False}
    resp = _run_quotas_with_org(org_data)
    assert resp.status_code == 200
    body = resp.json()
    assert body["plan"] == plan
    assert body["concurrent_comparisons_allowed"] == expected_concurrency


# ---------------------------------------------------------------------------
# POST /sdk/comparisons rejects inline BYOK keys (#115)
# ---------------------------------------------------------------------------
def _post_create_comparison(payload):
    from unittest.mock import AsyncMock
    from app.auth.dependencies import get_any_context

    mock_db = _mock_supabase_chain([{"id": "cmp-1"}])
    mock_db.insert.return_value = mock_db
    app.dependency_overrides[get_any_context] = lambda: ApiKeyContext(
        org_id="org-1", api_key_id="key-1", scopes=["read", "write"]
    )
    try:
        with patch("app.routes.sdk.comparisons._service_client", return_value=mock_db), \
             patch("app.routes.sdk.comparisons.enqueue", new_callable=AsyncMock) as enq:
            resp = TestClient(app).post("/sdk/comparisons", json=payload)
            return resp, mock_db, enq
    finally:
        app.dependency_overrides.clear()


def _post_real_app(path, payload):
    """POST through the real app (app.main) so its global 422 handler is exercised."""
    from app.auth.dependencies import get_any_context
    from app.main import app as real_app

    real_app.dependency_overrides[get_any_context] = lambda: ApiKeyContext(
        org_id="org-1", api_key_id="key-1", scopes=["read", "write"]
    )
    try:
        return TestClient(real_app, raise_server_exceptions=False).post(path, json=payload)
    finally:
        real_app.dependency_overrides.clear()


def test_create_comparison_rejects_inline_byok_keys():
    secret = "sk-inline-secret-value"
    resp, db, enq = _post_create_comparison({
        "raw_prompt_text": "hi", "model_ids": ["gpt-4"], "byok_keys": {"openai": secret},
    })
    assert resp.status_code == 400
    assert resp.json() == {"detail": (
        "Inline BYOK keys (byok_keys) are not supported on POST /sdk/comparisons, "
        "which always runs asynchronously. "
        "Omit byok_keys and save the provider key in the dashboard (Settings → Provider Keys)."
    )}
    assert secret not in resp.text
    db.insert.assert_not_called()
    enq.assert_not_called()


@pytest.mark.parametrize("extra", [{}, {"byok_keys": None}, {"byok_keys": {}}])
def test_create_comparison_without_inline_keys_unchanged(extra):
    resp, db, enq = _post_create_comparison(
        {"raw_prompt_text": "hi", "model_ids": ["gpt-4"], **extra}
    )
    assert resp.status_code == 200
    assert resp.json() == {"comparison_id": "cmp-1", "status": "pending"}
    enq.assert_called_once()


def test_create_comparison_malformed_byok_keys_does_not_echo_value():
    resp = _post_real_app("/sdk/comparisons", {
        "raw_prompt_text": "hi", "model_ids": ["gpt-4"], "byok_keys": "sk-SECRET",
    })
    assert resp.status_code == 422
    assert "sk-SECRET" not in resp.text
    assert all("loc" in d and "msg" in d for d in resp.json()["detail"])


def test_create_comparison_validation_error_does_not_echo_byok_keys():
    resp = _post_real_app("/sdk/comparisons", {
        "raw_prompt_text": "hi", "byok_keys": {"openai": "sk-SECRET1"},
    })
    assert resp.status_code == 422
    assert "sk-SECRET" not in resp.text
    detail = resp.json()["detail"]
    assert detail and all("loc" in d and "msg" in d for d in detail)
