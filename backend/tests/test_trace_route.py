"""GET /sdk/trace/{request_id}."""
from __future__ import annotations

from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.auth.dependencies import get_any_context
from app.models.auth import ApiKeyContext, UserContext
from app.routes.sdk import router as sdk_router

app = FastAPI()
app.include_router(sdk_router)

ORG_A = "00000000-0000-0000-0000-00000000000a"
ORG_B = "00000000-0000-0000-0000-00000000000b"
KEY_CTX = ApiKeyContext(org_id=ORG_A, api_key_id="key-1", scopes=["read"])
USER_CTX = UserContext(user_id="u1", org_id=ORG_A, role="member", jwt_token="tok")


class FakeDb:
    """In-memory stand-in that really applies .eq() filters and column selection."""

    def __init__(self, tables):
        self.tables = tables
        self.table = None
        self.filters = []
        self.cols = None

    def schema(self, _):
        return self

    def from_(self, table):
        self.table, self.filters, self.cols = table, [], None
        return self

    def select(self, cols):
        self.cols = [c.strip() for c in cols.split(",")]
        return self

    def eq(self, key, value):
        self.filters.append((key, value))
        return self

    def order(self, *a, **k):
        return self

    def limit(self, *a, **k):
        return self

    def execute(self):
        rows = [r for r in self.tables.get(self.table, []) if all(r.get(k) == v for k, v in self.filters)]
        if self.cols:
            rows = [{c: r.get(c) for c in self.cols} for r in rows]
        return SimpleNamespace(data=rows)


def _tables():
    return {
        "api_request_log": [
            {"request_id": "req-1", "org_id": ORG_A, "method": "POST", "route": "/sdk/prompts",
             "status": 201, "latency_ms": 5, "created_at": "2026-11-30T10:00:00Z", "key_prefix": "lx_abcdef012345"},
            {"request_id": "req-1", "org_id": ORG_A, "method": "JOB", "route": "job:score_outputs",
             "status": 200, "latency_ms": 900, "created_at": "2026-11-30T10:00:02Z", "key_prefix": None},
            {"request_id": "req-b", "org_id": ORG_B, "method": "GET", "route": "/sdk/prompts",
             "status": 200, "latency_ms": 3, "created_at": "2026-11-30T10:00:00Z", "key_prefix": None},
        ],
        "audit_events": [
            {"id": "a1", "org_id": ORG_A, "request_id": "req-1", "action": "prompt.create",
             "entity_type": "prompt", "entity_id": "p1", "actor_type": "api_key", "actor_id": "key-1",
             "created_at": "2026-11-30T10:00:00Z", "before": None, "after": {"name": "secret-ish"}},
            {"id": "a2", "org_id": ORG_B, "request_id": "req-b", "action": "prompt.create",
             "entity_type": "prompt", "entity_id": "p2", "actor_type": "user", "actor_id": "u9",
             "created_at": "2026-11-30T10:00:00Z", "before": None, "after": None},
        ],
    }


@pytest.fixture
def client(mocker):
    mocker.patch("app.routes.sdk.trace._service_client", return_value=FakeDb(_tables()))
    yield TestClient(app)
    app.dependency_overrides.clear()


def _as(ctx):
    app.dependency_overrides[get_any_context] = lambda: ctx


def test_trace_returns_rows_for_own_org(client):
    _as(KEY_CTX)
    r = client.get("/sdk/trace/req-1")
    assert r.status_code == 200
    body = r.json()
    assert body["request_id"] == "req-1"
    assert [x["route"] for x in body["requests"]] == ["/sdk/prompts", "job:score_outputs"]
    assert [e["action"] for e in body["audit_events"]] == ["prompt.create"]


def test_trace_works_for_member_user(client):
    _as(USER_CTX)
    assert client.get("/sdk/trace/req-1").status_code == 200


def test_trace_cross_org_returns_404(client):
    _as(KEY_CTX)  # org A asks for org B's request id
    r = client.get("/sdk/trace/req-b")
    assert r.status_code == 404
    assert r.json() == {"detail": "Trace not found"}  # identical to an unknown id: nothing leaks


def test_trace_excludes_before_after_payloads(client):
    _as(KEY_CTX)
    event = client.get("/sdk/trace/req-1").json()["audit_events"][0]
    assert "before" not in event and "after" not in event
    assert "secret-ish" not in client.get("/sdk/trace/req-1").text


def test_trace_unknown_id_404(client):
    _as(KEY_CTX)
    assert client.get("/sdk/trace/nope").status_code == 404


@pytest.mark.parametrize("bad", ["bad%20id", "x" * 65, "a%3Bb"])
def test_trace_invalid_id_404(client, bad):
    _as(KEY_CTX)
    assert client.get(f"/sdk/trace/{bad}").status_code == 404


def test_trace_key_without_read_scope_403(client):
    _as(ApiKeyContext(org_id=ORG_A, api_key_id="key-2", scopes=[]))
    assert client.get("/sdk/trace/req-1").status_code == 403


def test_trace_viewer_role_403(client):
    _as(UserContext(user_id="u2", org_id=ORG_A, role="viewer", jwt_token="tok"))
    assert client.get("/sdk/trace/req-1").status_code == 403


def test_trace_requires_auth_401(client):
    r = client.get("/sdk/trace/req-1")
    assert r.status_code == 401
