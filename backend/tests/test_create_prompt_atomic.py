"""POST /dashboard/prompts creating a prompt and its first version in one request."""
from __future__ import annotations

from unittest.mock import MagicMock, patch

from fastapi import FastAPI
from postgrest.exceptions import APIError
from fastapi.testclient import TestClient

from app.auth.dependencies import get_user_context
from app.models.auth import UserContext
from app.routes.dashboard import router as dashboard_router

app = FastAPI()
app.include_router(dashboard_router)

CTX = UserContext(user_id="user-1", org_id="org-1", role="admin", jwt_token="tok")
MOD = "app.routes.dashboard.prompts"

BODY = {
    "slug": "my-slug",
    "name": "My Prompt",
    "description": "d",
    "tags": ["a", "b"],
    "initial_version": {
        "user_prompt_template": "SECRET TEMPLATE {{x}}",
        "variable_definitions": [{"name": "x", "type": "string"}],
        "label": "draft",
    },
}


def _result(data=None, count=None):
    r = MagicMock()
    r.data = data
    r.count = count
    return r


def _user_db(version_effect=None, version_data=None, tags_effect=None):
    """User client: create_prompt -> id, update_prompt -> ok, version RPC configurable."""
    db = MagicMock()
    db.schema.return_value = db

    def rpc(name, params):
        call = MagicMock()
        if name == "create_prompt":
            call.execute.return_value = _result("p-1")
        elif name == "update_prompt":
            if tags_effect:
                call.execute.side_effect = tags_effect
            else:
                call.execute.return_value = _result(None)
        else:
            if version_effect:
                call.execute.side_effect = version_effect
            else:
                call.execute.return_value = _result(version_data)
        return call

    db.rpc.side_effect = rpc
    return db


def _service_db():
    db = MagicMock()
    for m in ("schema", "from_", "select", "eq", "is_", "maybe_single", "delete"):
        getattr(db, m).return_value = db
    db.execute.return_value = _result({"id": "p-1"}, count=0)
    return db


def _post(user_db, service_db, body=BODY):
    app.dependency_overrides[get_user_context] = lambda: CTX
    try:
        with patch(f"{MOD}._user_client", return_value=user_db), \
             patch(f"{MOD}._service_client", return_value=service_db), \
             patch(f"{MOD}.record_audit_event") as audit:
            resp = TestClient(app).post("/dashboard/prompts", json=body)
    finally:
        app.dependency_overrides.clear()
    return resp, audit


def _rpc_names(db):
    return [c.args[0] for c in db.rpc.call_args_list]


def _deleted_tables(db):
    return [c.args[0] for c in db.from_.call_args_list]


def _assert_only_rollback(audit, reason, *, prompt_deleted, tags_applied):
    assert [c.args[1] for c in audit.call_args_list] == ["prompt.create_rolled_back"]
    call = audit.call_args_list[0]
    assert call.args[2:4] == ("prompt", "p-1")
    assert call.kwargs["after"] == {
        "slug": "my-slug",
        "reason": reason,
        "prompt_deleted": prompt_deleted,
        "tags_applied": tags_applied,
    }


def test_create_with_initial_version_calls_both_rpcs_and_audits_twice():
    user_db = _user_db(version_data=[{"id": "v-1"}])
    resp, audit = _post(user_db, _service_db())
    assert resp.status_code == 201
    assert resp.json() == {"id": "p-1", "version_id": "v-1"}
    assert "create_prompt" in _rpc_names(user_db)
    assert "create_prompt_version_with_vault" in _rpc_names(user_db)
    assert [c.args[1] for c in audit.call_args_list] == ["prompt.create", "prompt_version.create"]
    assert audit.call_args_list[0].kwargs["after"]["tags"] == ["a", "b"]
    assert "SECRET TEMPLATE" not in str(audit.call_args_list)


def test_create_with_tags_calls_update_prompt():
    user_db = _user_db()
    body = {"slug": "my-slug", "name": "N", "tags": ["a"]}
    resp, _ = _post(user_db, _service_db(), body)
    assert resp.status_code == 201
    assert resp.json() == {"id": "p-1"}
    user_db.rpc.assert_any_call("update_prompt", {"p_id": "p-1", "p_tags": ["a"]})


def test_version_rpc_raising_compensates_and_returns_502():
    user_db = _user_db(version_effect=RuntimeError("boom"))
    service_db = _service_db()
    resp, audit = _post(user_db, service_db)
    assert resp.status_code == 502
    assert resp.json()["detail"] == "Could not create the prompt; nothing was saved"
    assert _deleted_tables(service_db)[-2:] == ["prompt_versions", "prompts"]
    service_db.eq.assert_any_call("prompt_id", "p-1")
    service_db.eq.assert_any_call("id", "p-1")
    service_db.eq.assert_any_call("organisation_id", "org-1")
    _assert_only_rollback(audit, "version_failed", prompt_deleted=True, tags_applied=True)


def test_version_rpc_empty_data_compensates_and_returns_502():
    user_db = _user_db(version_data=[])
    service_db = _service_db()
    resp, audit = _post(user_db, service_db)
    assert resp.status_code == 502
    assert _deleted_tables(service_db)[-2:] == ["prompt_versions", "prompts"]
    _assert_only_rollback(audit, "version_failed", prompt_deleted=True, tags_applied=True)


def test_tags_failure_compensates_and_returns_502():
    user_db = _user_db(tags_effect=RuntimeError("boom"))
    service_db = _service_db()
    resp, audit = _post(user_db, service_db)
    assert resp.status_code == 502
    assert _deleted_tables(service_db)[-2:] == ["prompt_versions", "prompts"]
    _assert_only_rollback(audit, "tags_failed", prompt_deleted=True, tags_applied=False)


def test_version_failure_without_tags_reports_tags_not_applied():
    user_db = _user_db(version_effect=RuntimeError("boom"))
    body = {**BODY, "tags": []}
    resp, audit = _post(user_db, _service_db(), body)
    assert resp.status_code == 502
    _assert_only_rollback(audit, "version_failed", prompt_deleted=True, tags_applied=False)


def test_compensation_failure_returns_partial_prompt_detail():
    user_db = _user_db(version_effect=RuntimeError("boom"))
    service_db = _service_db()
    service_db.execute.side_effect = RuntimeError("delete failed")
    resp, audit = _post(user_db, service_db)
    assert resp.status_code == 502
    assert resp.json()["detail"] == "Could not create the prompt; a partial prompt may remain — contact support"
    _assert_only_rollback(audit, "version_failed", prompt_deleted=False, tags_applied=True)


def test_rollback_audit_never_contains_template_or_error_text():
    user_db = _user_db(version_effect=RuntimeError("boom SECRET TEMPLATE"))
    resp, audit = _post(user_db, _service_db())
    assert resp.status_code == 502
    assert "SECRET TEMPLATE" not in str(audit.call_args_list)
    assert "boom" not in str(audit.call_args_list)


def test_duplicate_slug_returns_409():
    user_db = MagicMock()
    user_db.schema.return_value = user_db
    user_db.rpc.return_value.execute.side_effect = APIError(
        {"message": "duplicate key value", "code": "23505", "details": "", "hint": ""}
    )
    resp, audit = _post(user_db, _service_db())
    assert resp.status_code == 409
    assert resp.json()["detail"] == "A prompt with this slug already exists"
    audit.assert_not_called()


def test_other_api_error_is_not_converted_to_409():
    user_db = MagicMock()
    user_db.schema.return_value = user_db
    user_db.rpc.return_value.execute.side_effect = APIError(
        {"message": "nope", "code": "42501", "details": "", "hint": ""}
    )
    app.dependency_overrides[get_user_context] = lambda: CTX
    try:
        with patch(f"{MOD}._user_client", return_value=user_db), \
             patch(f"{MOD}._service_client", return_value=_service_db()), \
             patch(f"{MOD}.record_audit_event"):
            resp = TestClient(app, raise_server_exceptions=False).post("/dashboard/prompts", json=BODY)
    finally:
        app.dependency_overrides.clear()
    assert resp.status_code == 500


def test_underscore_slug_rejected_with_422():
    resp, _ = _post(_user_db(), _service_db(), {**BODY, "slug": "my_prompt"})
    assert resp.status_code == 422
