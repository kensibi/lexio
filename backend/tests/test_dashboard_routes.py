"""Dashboard route tests."""
from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.models.auth import UserContext
from app.routes.dashboard import router as dashboard_router

app = FastAPI()
app.include_router(dashboard_router)

ADMIN_CTX = UserContext(user_id="user-1", org_id="org-1", role="admin", jwt_token="tok")
MEMBER_CTX = UserContext(user_id="user-2", org_id="org-1", role="member", jwt_token="tok2")
OWNER_CTX = UserContext(user_id="user-3", org_id="org-1", role="owner", jwt_token="tok3")


def _mock_rpc(return_data=None):
    """Mock a supabase client whose rpc() call returns return_data."""
    mock = MagicMock()
    execute_result = MagicMock()
    execute_result.data = return_data
    mock.schema.return_value = mock
    mock.rpc.return_value = mock
    mock.execute.return_value = execute_result
    return mock


def _mock_supabase_chain(data):
    mock = MagicMock()
    execute_result = MagicMock()
    execute_result.data = data
    mock.schema.return_value = mock
    mock.from_.return_value = mock
    mock.select.return_value = mock
    mock.eq.return_value = mock
    mock.order.return_value = mock
    mock.range.return_value = mock
    mock.is_.return_value = mock
    mock.single.return_value = mock
    mock.maybe_single.return_value = mock
    mock.insert.return_value = mock
    mock.execute.return_value = execute_result
    return mock


# ---------------------------------------------------------------------------
# test_create_prompt_requires_jwt
# ---------------------------------------------------------------------------
def test_create_prompt_requires_jwt():
    client = TestClient(app)
    resp = client.post("/dashboard/prompts", json={"slug": "s", "name": "n"})
    assert resp.status_code == 401


# ---------------------------------------------------------------------------
# test_create_prompt_calls_rpc
# ---------------------------------------------------------------------------
def test_create_prompt_calls_rpc():
    from app.auth.dependencies import get_user_context

    mock_db = _mock_rpc(return_data="new-prompt-id")

    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.prompts._user_client", return_value=mock_db):
        client = TestClient(app)
        resp = client.post(
            "/dashboard/prompts",
            json={"slug": "my-slug", "name": "My Prompt"},
        )

    app.dependency_overrides.clear()
    assert resp.status_code == 201
    mock_db.rpc.assert_called_once_with("create_prompt", {
        "p_slug": "my-slug",
        "p_name": "My Prompt",
        "p_description": None,
    })


# ---------------------------------------------------------------------------
# test_delete_prompt_calls_rpc
# ---------------------------------------------------------------------------
def test_delete_prompt_calls_rpc():
    from app.auth.dependencies import get_user_context

    mock_db = _mock_rpc()

    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.prompts._user_client", return_value=mock_db):
        client = TestClient(app)
        resp = client.delete("/dashboard/prompts/prompt-123")

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    mock_db.rpc.assert_called_once_with("delete_prompt", {"p_id": "prompt-123"})


# ---------------------------------------------------------------------------
# test_promote_version_uses_the_shared_promotion_service
# (full behaviour: test_promotion_service.py / test_promotion_routes.py)
# ---------------------------------------------------------------------------
def test_promote_version_uses_the_shared_promotion_service():
    from unittest.mock import AsyncMock

    from app.auth.dependencies import get_user_context

    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.prompts.promotion.promote", new=AsyncMock(return_value={})) as promote:
        client = TestClient(app)
        resp = client.post("/dashboard/prompts/prompt-123/versions/ver-456/promote")

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    assert resp.json() == {"promoted": True, "prompt_version_id": "ver-456"}
    promote.assert_awaited_once_with(ADMIN_CTX, "prompt-123", version_id="ver-456")


# ---------------------------------------------------------------------------
# test_generate_api_key_returns_raw_key_once
# ---------------------------------------------------------------------------
def test_generate_api_key_returns_raw_key_once():
    from app.auth.dependencies import get_user_context, require_role

    key_row = {
        "id": "key-id-1",
        "name": "my-key",
        "key_prefix": "lx_live_abc123_",
        "scopes": ["read"],
        "created_at": "2024-01-01",
    }

    mock_db = MagicMock()
    execute_result = MagicMock()
    execute_result.data = [key_row]
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.single.return_value = mock_db
    mock_db.insert.return_value = mock_db
    mock_db.execute.return_value = execute_result

    def _admin_dep():
        return ADMIN_CTX

    app.dependency_overrides[get_user_context] = _admin_dep
    with patch("app.routes.dashboard.keys._service_client", return_value=mock_db):
        client = TestClient(app)
        resp = client.post(
            "/dashboard/keys",
            json={"name": "my-key", "scopes": ["read"]},
        )

    app.dependency_overrides.clear()
    assert resp.status_code == 201
    body = resp.json()
    assert "raw_key" in body
    assert body["raw_key"].startswith("lx_live_")


# ---------------------------------------------------------------------------
# test_revoke_key_calls_rpc
# ---------------------------------------------------------------------------
def test_revoke_key_calls_rpc():
    from app.auth.dependencies import get_user_context

    user_db = _mock_rpc()
    service_db = _mock_supabase_chain({"key_vault_id": "vault-1"})

    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.keys._user_client", return_value=user_db), \
         patch("app.routes.dashboard.keys._service_client", return_value=service_db), \
         patch("app.routes.dashboard.keys.record_audit_event") as audit:
        client = TestClient(app)
        resp = client.delete("/dashboard/keys/key-abc")

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    user_db.schema.assert_called_once_with("api")
    user_db.rpc.assert_called_once_with("revoke_api_key", {"p_key_id": "key-abc"})
    audit.assert_called_once()
    assert audit.call_args.args[1] == "api_key.revoke"


def test_revoke_key_stops_rate_limit_attribution_immediately():
    from unittest.mock import AsyncMock

    from app.auth.dependencies import get_user_context

    user_db = _mock_rpc()
    service_db = _mock_supabase_chain({"key_vault_id": "vault-1"})

    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.keys._user_client", return_value=user_db), \
         patch("app.routes.dashboard.keys._service_client", return_value=service_db), \
         patch("app.routes.dashboard.keys.record_audit_event"), \
         patch("app.routes.dashboard.keys.mark_key_revoked", new=AsyncMock()) as mark:
        resp = TestClient(app).delete("/dashboard/keys/key-abc")

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    mark.assert_awaited_once()
    assert mark.await_args.args[1] == "key-abc"


def test_revoke_key_failure_returns_error_and_no_audit():
    from app.auth.dependencies import get_user_context

    user_db = _mock_rpc()
    user_db.execute.side_effect = RuntimeError("function not found")
    service_db = _mock_supabase_chain({"key_vault_id": "vault-1"})

    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.keys._user_client", return_value=user_db), \
         patch("app.routes.dashboard.keys._service_client", return_value=service_db), \
         patch("app.routes.dashboard.keys.record_audit_event") as audit:
        client = TestClient(app, raise_server_exceptions=False)
        resp = client.delete("/dashboard/keys/key-abc")

    app.dependency_overrides.clear()
    assert resp.status_code >= 500
    audit.assert_not_called()
    service_db.rpc.assert_not_called()


# ---------------------------------------------------------------------------
# test_update_member_role_requires_admin
# ---------------------------------------------------------------------------
def test_update_member_role_requires_admin():
    from app.auth.dependencies import get_user_context

    app.dependency_overrides[get_user_context] = lambda: MEMBER_CTX
    client = TestClient(app)
    resp = client.put("/dashboard/team/some-user/role", json={"role": "admin"})
    app.dependency_overrides.clear()
    assert resp.status_code == 403


# ---------------------------------------------------------------------------
# list_versions returns decrypted template_text, org-scoped
# ---------------------------------------------------------------------------
def test_list_versions_includes_template_text_and_is_org_scoped():
    from app.auth.dependencies import get_user_context

    rows = [{"id": "v1", "version_number": 1, "label": "stable", "is_stable": True,
             "created_at": "2024-01-01", "template_text": "Hello {{name}}"}]
    mock_db = _mock_supabase_chain(rows)

    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.prompts._service_client", return_value=mock_db):
        resp = TestClient(app).get("/dashboard/prompts/p1/versions")
    app.dependency_overrides.clear()

    assert resp.status_code == 200
    assert resp.json()["data"][0]["template_text"] == "Hello {{name}}"
    assert ("organisation_id", "org-1") in [c.args for c in mock_db.eq.call_args_list]
    assert "template_text" in mock_db.select.call_args_list[-1].args[0]


# ---------------------------------------------------------------------------
# team RPCs live in the api schema
# ---------------------------------------------------------------------------
def test_update_member_role_calls_api_schema_rpc():
    from app.auth.dependencies import get_user_context

    mock_db = _mock_rpc()
    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.team._user_client", return_value=mock_db), \
         patch("app.routes.dashboard.team.record_audit_event"):
        resp = TestClient(app).put("/dashboard/team/u-9/role", json={"role": "member"})
    app.dependency_overrides.clear()
    assert resp.status_code == 200
    mock_db.schema.assert_called_once_with("api")
    mock_db.rpc.assert_called_once_with("update_member_role", {"p_user_id": "u-9", "p_role": "member"})


def test_remove_member_calls_api_schema_rpc():
    from app.auth.dependencies import get_user_context

    mock_db = _mock_rpc()
    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.team._user_client", return_value=mock_db), \
         patch("app.routes.dashboard.team.record_audit_event"):
        resp = TestClient(app).delete("/dashboard/team/u-9")
    app.dependency_overrides.clear()
    assert resp.status_code == 200
    mock_db.schema.assert_called_once_with("api")
    mock_db.rpc.assert_called_once_with("remove_member", {"p_user_id": "u-9"})
