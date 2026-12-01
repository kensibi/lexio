"""The suggestion routes that change data or spend LLM budget need member+ (or a write key)."""
from __future__ import annotations

from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.auth.dependencies import get_any_context
from app.models.auth import ApiKeyContext, UserContext
from app.routes.dashboard import router as dashboard_router

app = FastAPI()
app.include_router(dashboard_router)

SID = "bbbbbbbb-0000-0000-0000-000000000001"

VIEWER = UserContext(user_id="u1", org_id="org-a", role="viewer", jwt_token="t")
MEMBER = UserContext(user_id="u2", org_id="org-a", role="member", jwt_token="t")
READ_KEY = ApiKeyContext(org_id="org-a", api_key_id="k1", scopes=["read"])
PROMOTE_KEY = ApiKeyContext(org_id="org-a", api_key_id="k2", scopes=["read", "promote"])
WRITE_KEY = ApiKeyContext(org_id="org-a", api_key_id="k3", scopes=["read", "write"])
RESTRICTED_KEY = ApiKeyContext(org_id="org-a", api_key_id="k4", scopes=["read", "write"], prompt_ids=["p1"])

MUTATIONS = [
    ("/dashboard/suggestions/generate", {"comparison_id": "c1"}),
    (f"/dashboard/suggestions/{SID}/apply", None),
    (f"/dashboard/suggestions/{SID}/feedback", {"event_type": "viewed"}),
]


@pytest.fixture(autouse=True)
def _clean():
    yield
    app.dependency_overrides.clear()


@pytest.fixture
def db(mocker):
    """A service client that finds no rows."""
    client = MagicMock()
    for name in ("schema", "from_", "select", "eq", "order", "limit", "maybe_single", "single"):
        getattr(client, name).return_value = client
    client.execute.return_value = MagicMock(data=None)
    mocker.patch("app.routes.dashboard.suggestions._service_client", return_value=client)
    return client


def as_ctx(ctx):
    app.dependency_overrides[get_any_context] = lambda: ctx


def post(path, body):
    return TestClient(app).post(path, json=body) if body is not None else TestClient(app).post(path)


@pytest.mark.parametrize("ctx", [VIEWER, READ_KEY, PROMOTE_KEY], ids=["viewer", "read-key", "promote-key"])
@pytest.mark.parametrize("path,body", MUTATIONS)
def test_callers_without_write_access_get_403(db, ctx, path, body):
    as_ctx(ctx)
    assert post(path, body).status_code == 403
    db.execute.assert_not_called()


def test_denial_messages(db):
    as_ctx(VIEWER)
    assert post(*MUTATIONS[0]).json()["detail"] == "Insufficient role"
    as_ctx(READ_KEY)
    assert post(*MUTATIONS[0]).json()["detail"] == "API key missing write scope"


@pytest.mark.parametrize("path,body", MUTATIONS)
def test_prompt_restricted_key_is_refused_on_mutations(db, path, body):
    as_ctx(RESTRICTED_KEY)
    assert post(path, body).status_code == 403
    db.execute.assert_not_called()


def test_prompt_restricted_key_is_refused_on_list(db):
    as_ctx(RESTRICTED_KEY)
    r = TestClient(app).get("/dashboard/suggestions", params={"comparison_id": "x"})
    assert r.status_code == 403
    db.execute.assert_not_called()


@pytest.mark.parametrize("ctx", [MEMBER, WRITE_KEY], ids=["member", "write-key"])
@pytest.mark.parametrize("path,body", MUTATIONS)
def test_callers_with_write_access_pass_the_gate(db, ctx, path, body):
    as_ctx(ctx)
    r = post(path, body)
    assert r.status_code == 404
    db.execute.assert_called()


@pytest.mark.parametrize("ctx", [VIEWER, READ_KEY], ids=["viewer", "read-key"])
def test_read_only_callers_can_still_list(db, ctx):
    db.execute.return_value = MagicMock(data=[])
    as_ctx(ctx)
    r = TestClient(app).get("/dashboard/suggestions", params={"comparison_id": "x"})
    assert r.status_code == 200 and r.json() == {"suggestions": []}


def test_authorization_runs_before_body_validation(db):
    as_ctx(VIEWER)
    r = post(f"/dashboard/suggestions/{SID}/feedback", {"event_type": "bogus"})
    assert r.status_code == 403
