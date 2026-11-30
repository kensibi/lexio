"""A key restricted to specific prompts (allowed_prompt_ids) must not touch any other prompt.

It is read + promote only (enforced at creation), so the remaining ways it could reach other
prompts' data are reads: prompt fetch/list, versions, comparisons and their results, test runs,
analytics and traces. Prompt reads are filtered to the allowlist; the org-wide routes refuse it.
"""
from __future__ import annotations

from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.auth.dependencies import get_any_context
from app.models.auth import ApiKeyContext, UserContext
from app.routes.sdk import router as sdk_router

app = FastAPI()
app.include_router(sdk_router)

MINE = "aaaaaaaa-0000-0000-0000-000000000001"
OTHER = "aaaaaaaa-0000-0000-0000-000000000002"

RESTRICTED = ApiKeyContext(org_id="org-a", api_key_id="k1", scopes=["read", "promote"], prompt_ids=[MINE])
UNRESTRICTED = ApiKeyContext(org_id="org-a", api_key_id="k2", scopes=["read", "promote"])
USER = UserContext(user_id="u1", org_id="org-a", role="admin", jwt_token="t")


@pytest.fixture(autouse=True)
def _clean():
    yield
    app.dependency_overrides.clear()


def as_ctx(ctx):
    app.dependency_overrides[get_any_context] = lambda: ctx


def prompt_row(prompt_id, slug):
    return {
        "id": prompt_id, "slug": slug,
        "prompt_versions_with_template": [{
            "id": "v1", "version_number": 3, "label": "stable", "is_stable": True,
            "template_text": "Hello", "variables": {},
        }],
    }


def single_fetch_db(row):
    db = MagicMock()
    for name in ("schema", "from_", "select", "eq", "in_", "order", "range", "contains", "maybe_single"):
        getattr(db, name).return_value = db
    db.execute.return_value = MagicMock(data=row, count=1)
    return db


# ------------------------------------------------------------- prompt fetch / list
def test_restricted_key_can_fetch_a_prompt_on_its_allowlist(mocker):
    mocker.patch("app.routes.sdk.prompts._service_client", return_value=single_fetch_db(prompt_row(MINE, "mine")))
    mocker.patch("app.routes.sdk.prompts._log_invocation")
    as_ctx(RESTRICTED)
    r = TestClient(app).get("/sdk/prompts", params={"slug": "mine"})
    assert r.status_code == 200 and r.json()["version_number"] == 3


def test_restricted_key_cannot_fetch_another_prompts_template(mocker):
    mocker.patch("app.routes.sdk.prompts._service_client", return_value=single_fetch_db(prompt_row(OTHER, "other")))
    mocker.patch("app.routes.sdk.prompts._log_invocation")
    as_ctx(RESTRICTED)
    r = TestClient(app).get("/sdk/prompts", params={"slug": "other"})
    assert r.status_code == 404
    assert "Hello" not in r.text


def test_unrestricted_key_still_fetches_any_prompt(mocker):
    mocker.patch("app.routes.sdk.prompts._service_client", return_value=single_fetch_db(prompt_row(OTHER, "other")))
    mocker.patch("app.routes.sdk.prompts._log_invocation")
    as_ctx(UNRESTRICTED)
    assert TestClient(app).get("/sdk/prompts", params={"slug": "other"}).status_code == 200


def test_prompt_list_is_filtered_to_the_allowlist_for_a_restricted_key(mocker):
    db = single_fetch_db([])
    mocker.patch("app.routes.sdk.prompts._service_client", return_value=db)
    mocker.patch("app.routes.sdk.prompts._log_invocation")
    as_ctx(RESTRICTED)
    assert TestClient(app).get("/sdk/prompts").status_code == 200
    db.in_.assert_called_once_with("id", [MINE])


def test_prompt_list_is_not_filtered_for_an_unrestricted_key_or_a_user(mocker):
    db = single_fetch_db([])
    mocker.patch("app.routes.sdk.prompts._service_client", return_value=db)
    mocker.patch("app.routes.sdk.prompts._log_invocation")
    for ctx in (UNRESTRICTED, USER):
        as_ctx(ctx)
        assert TestClient(app).get("/sdk/prompts").status_code == 200
    db.in_.assert_not_called()


# ------------------------------------------------- routes a restricted key may not use
DENIED = [
    ("get", "/sdk/comparisons"),
    ("post", "/sdk/comparisons"),
    ("get", "/sdk/comparisons/c1"),
    ("get", "/sdk/comparisons/c1/result"),
    ("post", "/sdk/tests"),
    ("get", "/sdk/tests/run-1"),
    ("get", "/sdk/analytics/invocations"),
    ("get", "/sdk/trace/req-1"),
    ("post", "/sdk/prompts"),
    ("patch", "/sdk/prompts/p1"),
    ("delete", "/sdk/prompts/p1"),
    ("get", "/sdk/prompts/p1/versions"),
    ("post", "/sdk/prompts/p1/versions"),
    ("patch", "/sdk/prompts/p1/versions/v1"),
    ("delete", "/sdk/prompts/p1/versions/v1"),
]


@pytest.mark.parametrize("method,path", DENIED)
def test_restricted_key_is_refused_on_routes_that_expose_org_wide_data(method, path):
    as_ctx(RESTRICTED)
    client = TestClient(app, raise_server_exceptions=False)
    r = getattr(client, method)(path, json={}) if method in ("post", "patch") else getattr(client, method)(path)
    assert r.status_code == 403, f"{method.upper()} {path} -> {r.status_code}"
    assert "restricted" in r.text.lower()


def test_restricted_key_may_still_check_its_quota(mocker):
    from app.routes.sdk import quotas

    mocker.patch.object(quotas, "_service_client", return_value=single_fetch_db({}))
    as_ctx(RESTRICTED)
    r = TestClient(app, raise_server_exceptions=False).get("/sdk/quotas")
    assert r.status_code != 403


def test_unrestricted_key_passes_the_dependency_on_the_same_routes():
    """The 403 above comes from the restriction, not from the routes always refusing."""
    as_ctx(UNRESTRICTED)
    client = TestClient(app, raise_server_exceptions=False)
    statuses = {client.get(p).status_code for _, p in DENIED if _ == "get" and "/trace" not in p}
    assert 403 not in statuses
