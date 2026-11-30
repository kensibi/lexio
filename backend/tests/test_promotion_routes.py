"""POST /sdk/prompts/{ref}/promote | rollback, GET .../promotions, and the dashboard promote route."""
from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import tracing
from app.auth.dependencies import get_any_context, get_user_context
from app.models.auth import ApiKeyContext, UserContext
from app.routes.dashboard import router as dashboard_router
from app.routes.sdk import router as sdk_router
from tests.fakes import FakeApiError, FakeDb

ORG_A, ORG_B = "org-a", "org-b"
A1 = "aaaaaaaa-0000-0000-0000-000000000001"
A2 = "aaaaaaaa-0000-0000-0000-000000000002"
B1 = "bbbbbbbb-0000-0000-0000-000000000001"
V1 = "cccccccc-0000-0000-0000-000000000001"
V2 = "cccccccc-0000-0000-0000-000000000002"

CHANGED = {
    "changed": True, "already_live": False, "dry_run": False, "prompt_id": A1, "action": "promote",
    "from": {"id": V1, "version_number": 1}, "to": {"id": V2, "version_number": 2}, "event_id": "evt-1",
}

app = FastAPI()
app.include_router(sdk_router)
app.include_router(dashboard_router)

CI_KEY = ApiKeyContext(org_id=ORG_A, api_key_id="key-ci", scopes=["read", "promote"])
READ_KEY = ApiKeyContext(org_id=ORG_A, api_key_id="key-read", scopes=["read", "write", "admin"])


@pytest.fixture(autouse=True)
def _clean():
    tracing._current.set(None)
    yield
    tracing._current.set(None)
    app.dependency_overrides.clear()


@pytest.fixture
def db(mocker):
    fake = FakeDb({
        "prompts": [
            {"id": A1, "slug": "greet", "organisation_id": ORG_A, "deleted_at": None},
            {"id": A2, "slug": "other", "organisation_id": ORG_A, "deleted_at": None},
            {"id": B1, "slug": "greet", "organisation_id": ORG_B, "deleted_at": None},
        ],
        "prompt_versions": [
            {"id": V1, "prompt_id": A1, "version_number": 1},
            {"id": V2, "prompt_id": A1, "version_number": 2},
        ],
        "webhooks": [], "promotion_events": [], "idempotency_keys": [],
    })
    fake.rpc_result = dict(CHANGED)
    mocker.patch("app.services.promotion._service_client", return_value=fake)
    mocker.patch("app.services.idempotency._service_client", return_value=fake)
    mocker.patch("app.services.promotion.enqueue", new=AsyncMock())
    mocker.patch("app.services.promotion.record_audit_event")
    return fake


def as_ctx(ctx):
    app.dependency_overrides[get_any_context] = lambda: ctx


def post(path, body=None, key=None):
    headers = {"Idempotency-Key": key} if key else {}
    return TestClient(app).post(path, json=body or {}, headers=headers)


# -------------------------------------------------------------------- promote
def test_promote_happy_path(db):
    as_ctx(CI_KEY)
    tracing.start_trace("req-1")
    r = post("/sdk/prompts/greet/promote", {"version_number": 2})
    assert r.status_code == 200
    body = r.json()
    assert body["changed"] is True and body["slug"] == "greet" and body["to"]["version_number"] == 2


def test_promote_passes_selector_and_expectation(db):
    as_ctx(CI_KEY)
    post("/sdk/prompts/greet/promote", {"version_number": 2, "expected_current_version": 1, "dry_run": True})
    _, params = db.rpc_calls[0]
    assert (params["p_version_id"], params["p_expected_current_version"], params["p_dry_run"]) == (V2, 1, True)


def test_promote_rejects_unknown_body_fields(db):
    as_ctx(CI_KEY)
    r = post("/sdk/prompts/greet/promote", {"version_number": 2, "dryrun": True})  # typo must not be silently ignored
    assert r.status_code == 422
    assert db.rpc_calls == []


def test_promote_without_selector_is_422(db):
    as_ctx(CI_KEY)
    assert post("/sdk/prompts/greet/promote", {}).status_code == 422


def test_promote_forbidden_without_promote_scope(db):
    as_ctx(READ_KEY)
    r = post("/sdk/prompts/greet/promote", {"version_number": 2})
    assert r.status_code == 403 and r.json() == {"error": "missing_promote_scope"}
    assert db.rpc_calls == []


def test_cross_org_promote_is_404_and_changes_nothing(db):
    as_ctx(ApiKeyContext(org_id=ORG_B, api_key_id="key-b", scopes=["promote"]))
    r = post(f"/sdk/prompts/{A1}/promote", {"version_number": 2})
    assert r.status_code == 404 and r.json() == {"error": "prompt_not_found"}
    assert db.rpc_calls == []


def test_prompt_scoped_key_cannot_promote_another_prompt(db):
    as_ctx(ApiKeyContext(org_id=ORG_A, api_key_id="k", scopes=["promote"], prompt_ids=[A2]))
    r = post("/sdk/prompts/greet/promote", {"version_number": 2})
    assert r.status_code == 404
    assert db.rpc_calls == []


def test_stale_expected_version_is_409_with_current_version(db):
    as_ctx(CI_KEY)
    db.rpc_error = FakeApiError("LX409", "stale_expected_version", "3")
    r = post("/sdk/prompts/greet/promote", {"version_number": 2, "expected_current_version": 1})
    assert r.status_code == 409
    assert r.json() == {"error": "stale_expected_version", "current_version": 3}


def test_responses_carry_the_request_id_header_set_by_the_middleware(db):
    from app.middleware.logging import TracingMiddleware

    traced = FastAPI()
    traced.include_router(sdk_router)
    traced.add_middleware(TracingMiddleware)
    traced.dependency_overrides[get_any_context] = lambda: CI_KEY
    import unittest.mock as m
    with m.patch("app.services.request_log.record_request", new=AsyncMock()):
        r = TestClient(traced).post(
            "/sdk/prompts/greet/promote", json={"version_number": 2}, headers={"X-Request-ID": "ci-77"}
        )
    assert r.headers["x-request-id"] == "ci-77"
    assert r.json()["request_id"] == "ci-77"
    assert db.rpc_calls[0][1]["p_request_id"] == "ci-77"


# ---------------------------------------------------------------- idempotency
def test_same_idempotency_key_replays_without_promoting_twice(db):
    as_ctx(CI_KEY)
    first = post("/sdk/prompts/greet/promote", {"version_number": 2}, key="run-1")
    second = post("/sdk/prompts/greet/promote", {"version_number": 2}, key="run-1")
    assert first.status_code == second.status_code == 200
    assert second.json() == first.json()
    assert "idempotent-replayed" not in first.headers
    assert second.headers["idempotent-replayed"] == "true"
    assert len(db.rpc_calls) == 1


def test_a_rerun_with_a_recomputed_expectation_replays_instead_of_conflicting(db):
    """CI re-runs recompute expected_current_version (it moved because of the first run).
    The guard is not the identity of the operation, so the same key + same target replays."""
    as_ctx(CI_KEY)
    first = post("/sdk/prompts/greet/promote", {"version_number": 2, "expected_current_version": 1}, key="gh-run-1")
    again = post("/sdk/prompts/greet/promote", {"version_number": 2, "expected_current_version": 2}, key="gh-run-1")
    assert first.status_code == again.status_code == 200
    assert again.headers["idempotent-replayed"] == "true"
    assert again.json() == first.json()
    assert len(db.rpc_calls) == 1


def test_dry_run_and_real_run_with_the_same_key_still_conflict(db):
    as_ctx(CI_KEY)
    post("/sdk/prompts/greet/promote", {"version_number": 2, "dry_run": True}, key="k1")
    r = post("/sdk/prompts/greet/promote", {"version_number": 2}, key="k1")
    assert r.status_code == 422 and r.json() == {"error": "idempotency_key_reused"}


def test_same_key_with_different_body_is_422_and_does_nothing(db):
    as_ctx(CI_KEY)
    post("/sdk/prompts/greet/promote", {"version_number": 2}, key="run-1")
    r = post("/sdk/prompts/greet/promote", {"version_number": 1}, key="run-1")
    assert r.status_code == 422 and r.json() == {"error": "idempotency_key_reused"}
    assert len(db.rpc_calls) == 1


def test_invalid_idempotency_key_is_422_before_any_work(db):
    as_ctx(CI_KEY)
    r = post("/sdk/prompts/greet/promote", {"version_number": 2}, key="bad key!")
    assert r.status_code == 422 and r.json() == {"error": "invalid_idempotency_key"}
    assert db.rpc_calls == []


def test_error_responses_are_not_stored_so_a_fixed_retry_can_succeed(db):
    as_ctx(CI_KEY)
    db.rpc_error = FakeApiError("LX409", "stale_expected_version", "3")
    assert post("/sdk/prompts/greet/promote", {"version_number": 2, "expected_current_version": 1}, key="run-9").status_code == 409
    assert db.upserts == []
    db.rpc_error = None
    assert post("/sdk/prompts/greet/promote", {"version_number": 2, "expected_current_version": 1}, key="run-9").status_code == 200


def test_requests_without_a_key_store_nothing(db):
    as_ctx(CI_KEY)
    post("/sdk/prompts/greet/promote", {"version_number": 2})
    assert db.upserts == []


def test_a_stored_response_is_never_replayed_to_a_caller_who_is_not_allowed(db):
    """Authorization happens before the idempotency lookup."""
    as_ctx(CI_KEY)
    post("/sdk/prompts/greet/promote", {"version_number": 2}, key="shared")
    as_ctx(READ_KEY)  # same org, no promote scope, same key and body
    r = post("/sdk/prompts/greet/promote", {"version_number": 2}, key="shared")
    assert r.status_code == 403
    assert "idempotent-replayed" not in r.headers


def test_idempotency_keys_do_not_cross_orgs(db):
    as_ctx(CI_KEY)
    post("/sdk/prompts/greet/promote", {"version_number": 2}, key="same")
    db.rpc_result = {**CHANGED, "prompt_id": B1}
    db.tables["prompt_versions"].append({"id": "dddddddd-0000-0000-0000-000000000001", "prompt_id": B1, "version_number": 2})
    as_ctx(ApiKeyContext(org_id=ORG_B, api_key_id="key-b", scopes=["promote"]))
    r = post("/sdk/prompts/greet/promote", {"version_number": 2}, key="same")
    assert r.status_code == 200
    assert "idempotent-replayed" not in r.headers
    assert len(db.rpc_calls) == 2


# ------------------------------------------------------------------- rollback
def test_rollback_happy_path(db):
    as_ctx(CI_KEY)
    db.rpc_result = {**CHANGED, "action": "rollback", "from": {"id": V2, "version_number": 2}, "to": {"id": V1, "version_number": 1}}
    r = post("/sdk/prompts/greet/rollback", {"expected_current_version": 2})
    assert r.status_code == 200 and r.json()["action"] == "rollback"
    name, params = db.rpc_calls[0]
    assert name == "rollback_prompt_for_org" and params["p_to_version_number"] is None


def test_rollback_with_explicit_target(db):
    as_ctx(CI_KEY)
    post("/sdk/prompts/greet/rollback", {"to_version": 1})
    assert db.rpc_calls[0][1]["p_to_version_number"] == 1


def test_rollback_no_target_is_409(db):
    as_ctx(CI_KEY)
    db.rpc_error = FakeApiError("LX410", "no_rollback_target")
    r = post("/sdk/prompts/greet/rollback", {})
    assert r.status_code == 409 and r.json() == {"error": "no_rollback_target"}


def test_rollback_replays_with_idempotency_key(db):
    as_ctx(CI_KEY)
    post("/sdk/prompts/greet/rollback", {}, key="rb-1")
    r = post("/sdk/prompts/greet/rollback", {}, key="rb-1")
    assert r.headers["idempotent-replayed"] == "true" and len(db.rpc_calls) == 1


def test_rollback_and_promote_with_the_same_key_do_not_collide(db):
    as_ctx(CI_KEY)
    post("/sdk/prompts/greet/promote", {"version_number": 2}, key="k")
    r = post("/sdk/prompts/greet/rollback", {}, key="k")
    assert r.status_code == 200 and "idempotent-replayed" not in r.headers
    assert len(db.rpc_calls) == 2


# -------------------------------------------------------------------- history
def test_history_lists_events_for_own_org_only(db):
    as_ctx(READ_KEY)
    db.tables["promotion_events"] = [
        {"id": "e1", "seq": 1, "org_id": ORG_A, "prompt_id": A1, "kind": "promote", "to_version_number": 1},
        {"id": "e2", "seq": 2, "org_id": ORG_B, "prompt_id": B1, "kind": "promote", "to_version_number": 1},
    ]
    r = TestClient(app).get("/sdk/prompts/greet/promotions")
    assert r.status_code == 200
    assert [e["id"] for e in r.json()["data"]] == ["e1"]


def test_history_cross_org_404(db):
    as_ctx(ApiKeyContext(org_id=ORG_B, api_key_id="kb", scopes=["read"]))
    assert TestClient(app).get(f"/sdk/prompts/{A1}/promotions").status_code == 404


# ------------------------------------------------------------------ dashboard
def as_user(role):
    app.dependency_overrides[get_user_context] = lambda: UserContext(user_id="u1", org_id=ORG_A, role=role, jwt_token="t")


@pytest.mark.parametrize("role", ["viewer", "member"])
def test_dashboard_promote_requires_admin(db, role):
    as_user(role)
    r = TestClient(app).post(f"/dashboard/prompts/{A1}/versions/{V2}/promote")
    assert r.status_code == 403
    assert db.rpc_calls == []


@pytest.mark.parametrize("role", ["admin", "owner"])
def test_dashboard_promote_goes_through_the_shared_function(db, role):
    as_user(role)
    r = TestClient(app).post(f"/dashboard/prompts/{A1}/versions/{V2}/promote")
    assert r.status_code == 200
    assert r.json() == {"promoted": True, "prompt_version_id": V2}  # response shape unchanged
    name, params = db.rpc_calls[0]
    assert name == "promote_version_for_org"
    assert params["p_actor_type"] == "user" and params["p_actor_id"] == "u1" and params["p_version_id"] == V2


def test_dashboard_promote_cross_org_is_404(db):
    as_user("admin")
    r = TestClient(app).post(f"/dashboard/prompts/{B1}/versions/{V2}/promote")
    assert r.status_code == 404
    assert db.rpc_calls == []
