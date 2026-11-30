"""GET /dashboard/usage."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.auth.dependencies import get_user_context
from app.models.auth import UserContext
from app.routes.dashboard import router as dashboard_router
from tests.fakes import FakeDb

ORG_A, ORG_B = "org-a", "org-b"
KEY = "11111111-1111-1111-1111-111111111111"

SUMMARY = {
    "totals": {"requests": 12, "succeeded": 4, "failed": 8,
               "failed_by": {"auth": 2, "rate_limited": 1, "client": 3, "server": 2}, "success_rate": 0.3333},
    "latency": {"p50_ms": 55.0, "p95_ms": 104.5},
    "series": [], "by_key": [], "by_prompt": [], "by_route": [], "by_sdk_version": [], "recent_failures": [],
}

app = FastAPI()
app.include_router(dashboard_router)


@pytest.fixture(autouse=True)
def _clean():
    yield
    app.dependency_overrides.clear()


@pytest.fixture
def db(mocker):
    fake = FakeDb()
    fake.rpc_result = dict(SUMMARY)
    mocker.patch("app.routes.dashboard.usage._service_client", return_value=fake)
    return fake


def as_user(role="member", org=ORG_A):
    app.dependency_overrides[get_user_context] = lambda: UserContext(user_id="u1", org_id=org, role=role, jwt_token="t")


def get(**params):
    return TestClient(app).get("/dashboard/usage", params=params)


def params_of(db):
    name, params = db.rpc_calls[0]
    assert name == "usage_summary"
    return params


def test_defaults_are_seven_days_sdk_scope_and_daily_buckets(db):
    as_user()
    before = datetime.now(timezone.utc)
    r = get()
    after = datetime.now(timezone.utc)
    assert r.status_code == 200
    p = params_of(db)
    assert p["p_org_id"] == ORG_A
    assert p["p_bucket"] == "day" and p["p_sdk_only"] is True
    assert p["p_api_key_id"] is None and p["p_prompt"] is None
    to_ts, from_ts = datetime.fromisoformat(p["p_to"]), datetime.fromisoformat(p["p_from"])
    assert before <= to_ts <= after
    assert abs((to_ts - from_ts) - timedelta(days=7)) < timedelta(seconds=1)


def test_24h_uses_hourly_buckets(db):
    as_user()
    get(range="24h")
    p = params_of(db)
    assert p["p_bucket"] == "hour"
    assert abs((datetime.fromisoformat(p["p_to"]) - datetime.fromisoformat(p["p_from"])) - timedelta(hours=24)) < timedelta(seconds=1)


def test_30d_uses_daily_buckets(db):
    as_user()
    get(range="30d")
    p = params_of(db)
    assert p["p_bucket"] == "day"
    assert abs((datetime.fromisoformat(p["p_to"]) - datetime.fromisoformat(p["p_from"])) - timedelta(days=30)) < timedelta(seconds=1)


def test_all_scope_turns_off_the_sdk_only_filter(db):
    as_user()
    get(scope="all")
    assert params_of(db)["p_sdk_only"] is False


def test_filters_are_passed_through(db):
    as_user()
    get(api_key_id=KEY, prompt="greet-v2")
    p = params_of(db)
    assert p["p_api_key_id"] == KEY and p["p_prompt"] == "greet-v2"


def test_the_organisation_comes_from_the_token_not_the_query(db):
    as_user(org=ORG_A)
    r = get(org_id=ORG_B, organisation_id=ORG_B, p_org_id=ORG_B)
    assert r.status_code == 200
    assert params_of(db)["p_org_id"] == ORG_A  # whatever the caller sends, only their own org is queried


def test_two_orgs_get_their_own_org_id(db):
    as_user(org=ORG_A)
    get()
    as_user(org=ORG_B)
    get()
    assert [c[1]["p_org_id"] for c in db.rpc_calls] == [ORG_A, ORG_B]


@pytest.mark.parametrize("query", [
    {"range": "90d"}, {"range": ""}, {"range": "1h"},
    {"api_key_id": "not-a-uuid"}, {"api_key_id": "1; drop table x"},
    {"prompt": "Bad Slug"}, {"prompt": "x" * 65}, {"prompt": "has/slash"},
    {"scope": "everything"},
])
def test_bad_parameters_are_rejected_before_the_database(db, query):
    as_user()
    r = get(**query)
    assert r.status_code == 422, query
    assert db.rpc_calls == []


@pytest.mark.parametrize("role,status", [("viewer", 403), ("member", 200), ("admin", 200), ("owner", 200)])
def test_roles(db, role, status):
    as_user(role=role)
    assert get().status_code == status
    if status == 403:
        assert db.rpc_calls == []


def test_unknown_role_is_forbidden(db):
    as_user(role="mystery")
    assert get().status_code == 403


def test_requires_authentication(db):
    r = get()  # no override, no Authorization header
    assert r.status_code == 401
    assert db.rpc_calls == []


def test_response_is_the_function_json_plus_the_range(db):
    as_user()
    body = get(range="7d").json()
    assert body["totals"] == SUMMARY["totals"]
    assert body["latency"] == SUMMARY["latency"]
    assert body["range"]["key"] == "7d" and body["range"]["bucket"] == "day"
    assert datetime.fromisoformat(body["range"]["from"]) < datetime.fromisoformat(body["range"]["to"])


def test_database_errors_are_a_500_that_leaks_nothing(db):
    as_user()
    db.rpc_error = RuntimeError("connection to db-internal-host:5432 refused, password=hunter2")
    r = get()
    assert r.status_code == 500
    assert "hunter2" not in r.text and "db-internal-host" not in r.text
    assert r.json() == {"detail": "Could not load usage"}


def test_an_empty_or_malformed_database_answer_is_a_500_not_a_crash(db):
    as_user()
    db.rpc_result = None
    assert get().status_code == 500
