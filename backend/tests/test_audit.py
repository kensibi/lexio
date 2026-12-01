"""Audit event recording tests.

Asserts every mutating dashboard/SDK-manage endpoint records an audit event,
that audit failures never fail the request, and that template text is never
included in audit payloads.
"""
from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.models.auth import ApiKeyContext, UserContext
from app.routes.dashboard import router as dashboard_router
from app.routes.sdk import router as sdk_router
from app.services.audit import _sanitize, record_audit_event

app = FastAPI()
app.include_router(dashboard_router)
app.include_router(sdk_router)

ADMIN_CTX = UserContext(user_id="00000000-0000-0000-0000-0000000000a1", org_id="00000000-0000-0000-0000-0000000000b1", role="admin", jwt_token="tok")
API_CTX = ApiKeyContext(org_id="00000000-0000-0000-0000-0000000000b1", api_key_id="00000000-0000-0000-0000-0000000000c1", scopes=["read", "write"])


def _chain(data, count=0):
    mock = MagicMock()
    execute_result = MagicMock()
    execute_result.data = data
    execute_result.count = count
    for m in ("schema", "from_", "table", "select", "eq", "order", "range",
              "limit", "is_", "not_", "like", "single", "maybe_single",
              "insert", "update", "delete", "rpc"):
        getattr(mock, m).return_value = mock
    mock.not_.is_.return_value = mock
    mock.execute.return_value = execute_result
    return mock


@pytest.fixture(autouse=True)
def _clear_overrides():
    yield
    app.dependency_overrides.clear()


def _override_user():
    from app.auth.dependencies import get_user_context, require_role
    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    # require_role returns per-route dependency closures; override auth at the
    # get_user_context level, and patch verify via TestClient headers is not
    # needed because require_role depends on get_user_context.


def _client():
    return TestClient(app)


# ---------------------------------------------------------------------------
# Dashboard: prompts
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("method,url,body,action,entity_type", [
    ("post", "/dashboard/prompts", {"slug": "s1", "name": "N"}, "prompt.create", "prompt"),
    ("put", "/dashboard/prompts/p1", {"name": "New"}, "prompt.update", "prompt"),
    ("delete", "/dashboard/prompts/p1", None, "prompt.delete", "prompt"),
    ("post", "/dashboard/prompts/p1/restore", None, "prompt.restore", "prompt"),
    # prompt_version.promote is audited by the shared promotion service; see test_promotion_service.py
])
def test_dashboard_prompt_mutations_record_audit(method, url, body, action, entity_type):
    _override_user()
    mock_db = _chain({"id": "p1"})
    with patch("app.routes.dashboard.prompts._user_client", return_value=mock_db), \
         patch("app.routes.dashboard.prompts._service_client", return_value=mock_db), \
         patch("app.routes.dashboard.prompts.record_audit_event") as audit:
        resp = getattr(_client(), method)(url, json=body) if body is not None else getattr(_client(), method)(url)
    assert resp.status_code in (200, 201)
    audit.assert_called_once()
    assert audit.call_args.args[1] == action
    assert audit.call_args.args[2] == entity_type


def test_dashboard_create_version_records_audit_without_template():
    _override_user()
    mock_db = _chain([{"id": "v1"}], count=0)
    with patch("app.routes.dashboard.prompts._user_client", return_value=mock_db), \
         patch("app.routes.dashboard.prompts._service_client", return_value=mock_db), \
         patch("app.routes.dashboard.prompts.record_audit_event") as audit:
        resp = _client().post(
            "/dashboard/prompts/p1/versions",
            json={"user_prompt_template": "SECRET TEMPLATE", "label": "stable"},
        )
    assert resp.status_code == 201
    audit.assert_called_once()
    assert audit.call_args.args[1] == "prompt_version.create"
    after = audit.call_args.kwargs["after"]
    assert "SECRET TEMPLATE" not in str(after)


# ---------------------------------------------------------------------------
# Dashboard: keys
# ---------------------------------------------------------------------------
def test_generate_api_key_records_audit():
    _override_user()
    mock_db = _chain([{"id": "k1", "name": "n", "key_prefix": "lx_live_x_", "scopes": ["read"], "created_at": "t"}])
    with patch("app.routes.dashboard.keys._service_client", return_value=mock_db), \
         patch("app.routes.dashboard.keys.record_audit_event") as audit:
        resp = _client().post("/dashboard/keys", json={"name": "n", "scopes": ["read"]})
    assert resp.status_code == 201
    audit.assert_called_once()
    assert audit.call_args.args[1] == "api_key.create"
    # raw key / hash must not appear in the audit payload
    assert "raw_key" not in (audit.call_args.kwargs.get("after") or {})


def test_revoke_api_key_records_audit():
    _override_user()
    mock_db = _chain({"key_vault_id": None})
    with patch("app.routes.dashboard.keys._service_client", return_value=mock_db), \
         patch("app.routes.dashboard.keys._user_client", return_value=mock_db), \
         patch("app.routes.dashboard.keys.record_audit_event") as audit:
        resp = _client().delete("/dashboard/keys/k1")
    assert resp.status_code == 200
    audit.assert_called_once()
    assert audit.call_args.args[1] == "api_key.revoke"


def test_register_provider_key_records_audit():
    _override_user()
    mock_db = _chain({"id": "u1", "byok_vault_secret_id": "vs1"})
    with patch("app.routes.dashboard.keys._service_client", return_value=mock_db), \
         patch("app.routes.dashboard.keys.record_audit_event") as audit:
        resp = _client().post("/dashboard/provider-keys", json={"provider": "openai", "plaintext_key": "sk-x"})
    assert resp.status_code == 201
    audit.assert_called_once()
    assert audit.call_args.args[1] == "provider_key.register"
    assert "sk-x" not in str(audit.call_args)


def test_revoke_provider_key_records_audit():
    _override_user()
    mock_db = _chain({"id": "k2", "byok_vault_secret_id": "vs1"})
    with patch("app.routes.dashboard.keys._service_client", return_value=mock_db), \
         patch("app.routes.dashboard.keys.record_audit_event") as audit:
        resp = _client().delete("/dashboard/provider-keys/openai")
    assert resp.status_code == 200
    audit.assert_called_once()
    assert audit.call_args.args[1] == "provider_key.revoke"


# ---------------------------------------------------------------------------
# Dashboard: team
# ---------------------------------------------------------------------------
def test_invite_member_records_audit():
    _override_user()
    admin_client = MagicMock()
    admin_client.auth.admin.invite_user_by_email.return_value = MagicMock(error=None)
    with patch("app.routes.dashboard.team.create_client", return_value=admin_client), \
         patch("app.routes.dashboard.team.record_audit_event") as audit:
        resp = _client().post("/dashboard/team/invite", json={"email": "a@b.co", "role": "member"})
    assert resp.status_code == 200
    audit.assert_called_once()
    assert audit.call_args.args[1] == "team.member_invite"


def test_update_member_role_records_audit():
    _override_user()
    with patch("app.routes.dashboard.team._user_client", return_value=_chain({})), \
         patch("app.routes.dashboard.team.record_audit_event") as audit:
        resp = _client().put("/dashboard/team/u9/role", json={"role": "viewer"})
    assert resp.status_code == 200
    audit.assert_called_once()
    assert audit.call_args.args[1] == "team.member_update"


def test_remove_member_records_audit():
    _override_user()
    with patch("app.routes.dashboard.team._user_client", return_value=_chain({})), \
         patch("app.routes.dashboard.team.record_audit_event") as audit:
        resp = _client().delete("/dashboard/team/u9")
    assert resp.status_code == 200
    audit.assert_called_once()
    assert audit.call_args.args[1] == "team.member_remove"


# ---------------------------------------------------------------------------
# Dashboard: webhooks
# ---------------------------------------------------------------------------
def test_create_webhook_records_audit():
    _override_user()
    mock_db = _chain([{"id": "w1", "url": "https://hooks.example.com/x", "events": ["e"], "created_at": "t"}])
    public = [(2, 1, 6, "", ("93.184.216.34", 443))]  # the URL guard resolves the host; keep the test offline
    with patch("app.routes.dashboard.webhooks._service_client", return_value=mock_db), \
         patch("app.services.url_guard.socket.getaddrinfo", return_value=public), \
         patch("app.routes.dashboard.webhooks.record_audit_event") as audit:
        resp = _client().post("/dashboard/webhooks", json={"url": "https://hooks.example.com/x", "events": ["e"]})
    assert resp.status_code == 201
    audit.assert_called_once()
    assert audit.call_args.args[1] == "webhook.create"
    assert "signing_secret" not in (audit.call_args.kwargs.get("after") or {})


def test_delete_webhook_records_audit():
    _override_user()
    mock_db = _chain({"id": "w1"})
    with patch("app.routes.dashboard.webhooks._service_client", return_value=mock_db), \
         patch("app.routes.dashboard.webhooks.record_audit_event") as audit:
        resp = _client().delete("/dashboard/webhooks/w1")
    assert resp.status_code == 200
    audit.assert_called_once()
    assert audit.call_args.args[1] == "webhook.delete"


# ---------------------------------------------------------------------------
# Dashboard: suggestions
# ---------------------------------------------------------------------------
def test_apply_suggestion_records_audit():
    from app.auth.dependencies import get_any_context
    app.dependency_overrides[get_any_context] = lambda: ADMIN_CTX
    service_db = _chain({
        "id": "s1", "organisation_id": ADMIN_CTX.org_id,
        "prompt_version_id": "pv1", "revised_prompt_text": "SECRET REVISED",
        "revised_system_prompt": None, "prompt_id": "pr1", "version_number": 2,
    })
    user_db = _chain([{"id": "nv1"}])
    with patch("app.routes.dashboard.suggestions._service_client", return_value=service_db), \
         patch("app.routes.dashboard.suggestions._user_client", return_value=user_db), \
         patch("app.routes.dashboard.suggestions.record_audit_event") as audit:
        resp = _client().post("/dashboard/suggestions/s1/apply")
    assert resp.status_code == 200
    audit.assert_called_once()
    assert audit.call_args.args[1] == "suggestion.apply"
    assert audit.call_args.args[2] == "prompt_version"
    assert audit.call_args.args[3] == "nv1"
    assert "SECRET REVISED" not in str(audit.call_args)


# ---------------------------------------------------------------------------
# SDK manage routes (API-key context)
# ---------------------------------------------------------------------------
def _override_api_key():
    from app.auth.dependencies import get_any_context
    app.dependency_overrides[get_any_context] = lambda: API_CTX


@pytest.mark.parametrize("method,url,body,action", [
    ("post", "/sdk/prompts", {"slug": "s1", "name": "N"}, "prompt.create"),
    ("patch", "/sdk/prompts/p1", {"name": "New"}, "prompt.update"),
    ("delete", "/sdk/prompts/p1", None, "prompt.delete"),
    ("post", "/sdk/prompts/p1/versions", {"template": "SECRET", "label": "stable"}, "prompt_version.create"),
    ("patch", "/sdk/prompts/p1/versions/v1", {"label": "beta"}, "prompt_version.update"),
    ("delete", "/sdk/prompts/p1/versions/v1", None, "prompt_version.delete"),
])
def test_sdk_manage_mutations_record_audit(method, url, body, action):
    _override_api_key()
    mock_db = _chain([{"id": "x1"}], count=0)
    with patch("app.routes.sdk.manage._service_client", return_value=mock_db), \
         patch("app.routes.sdk.manage._user_client", return_value=mock_db), \
         patch("app.routes.sdk.manage.record_audit_event") as audit:
        client = _client()
        resp = getattr(client, method)(url, json=body) if body is not None else getattr(client, method)(url)
    assert resp.status_code in (200, 201)
    audit.assert_called_once()
    assert audit.call_args.args[1] == action
    assert "SECRET" not in str(audit.call_args)


def test_sdk_create_prompt_rejects_underscore_slug():
    _override_api_key()
    resp = _client().post("/sdk/prompts", json={"slug": "my_prompt", "name": "N"})
    assert resp.status_code == 422


def test_sdk_empty_patch_skips_update_and_audit():
    _override_api_key()
    mock_db = _chain({"id": "p1"})
    with patch("app.routes.sdk.manage._service_client", return_value=mock_db), \
         patch("app.routes.sdk.manage.record_audit_event") as audit:
        resp = _client().patch("/sdk/prompts/p1", json={})
    assert resp.status_code == 200
    assert resp.json() == {"updated": False}
    audit.assert_not_called()
    mock_db.update.assert_not_called()


# ---------------------------------------------------------------------------
# record_audit_event unit behaviour
# ---------------------------------------------------------------------------
def test_record_audit_event_inserts_row():
    mock_db = _chain([])
    with patch("app.auth.dependencies._service_client", return_value=mock_db):
        record_audit_event(ADMIN_CTX, "prompt.create", "prompt", "e1", after={"name": "n"})
    mock_db.schema.assert_called_with("private")
    mock_db.from_.assert_called_with("audit_events")
    row = mock_db.insert.call_args.args[0]
    assert row["actor_type"] == "user"
    assert row["actor_id"] == ADMIN_CTX.user_id
    assert row["org_id"] == ADMIN_CTX.org_id
    assert row["action"] == "prompt.create"


def test_record_audit_event_api_key_actor():
    mock_db = _chain([])
    with patch("app.auth.dependencies._service_client", return_value=mock_db):
        record_audit_event(API_CTX, "prompt.delete", "prompt", "e1")
    row = mock_db.insert.call_args.args[0]
    assert row["actor_type"] == "api_key"
    assert row["actor_id"] == API_CTX.api_key_id


def test_record_audit_event_strips_template_fields():
    mock_db = _chain([])
    with patch("app.auth.dependencies._service_client", return_value=mock_db):
        record_audit_event(
            ADMIN_CTX, "prompt_version.create", "prompt_version", "v1",
            before={"template": "OLD SECRET", "label": "old"},
            after={"user_prompt_template": "NEW SECRET", "system_prompt": "SYS", "label": "new"},
        )
    row = mock_db.insert.call_args.args[0]
    assert row["before"] == {"label": "old"}
    assert row["after"] == {"label": "new"}


def test_record_audit_event_never_raises():
    with patch("app.auth.dependencies._service_client", side_effect=RuntimeError("db down")):
        record_audit_event(ADMIN_CTX, "prompt.create", "prompt", "e1")  # must not raise


def test_sanitize_none():
    assert _sanitize(None) is None


def test_audit_failure_does_not_fail_request():
    """End-to-end: audit insert blows up, request still succeeds."""
    _override_user()
    mock_db = _chain({"id": "w1"})
    with patch("app.routes.dashboard.webhooks._service_client", return_value=mock_db), \
         patch("app.auth.dependencies._service_client", side_effect=RuntimeError("audit db down")):
        resp = _client().delete("/dashboard/webhooks/w1")
    assert resp.status_code == 200
