"""`promote` scope and per-prompt allowlist: key resolution and creation."""
from __future__ import annotations

import hashlib
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.auth.api_key import resolve_api_key
from app.auth.dependencies import get_user_context
from app.models.auth import ApiKeyContext, UserContext
from app.routes.dashboard import router as dashboard_router

app = FastAPI()
app.include_router(dashboard_router)

ADMIN = UserContext(user_id="auth-1", org_id="org-1", role="admin", jwt_token="tok")
RAW_KEY = "abcdefghijklmnop_myapikey_extra"
P1 = "11111111-1111-1111-1111-111111111111"
P2 = "22222222-2222-2222-2222-222222222222"
FOREIGN = "99999999-9999-9999-9999-999999999999"


# ------------------------------------------------------------------ resolution
def _sb(row):
    response = MagicMock()
    response.data = row
    chain = MagicMock()
    chain.execute = MagicMock(return_value=response)
    for name in ("eq", "single", "maybe_single", "is_", "update", "select", "table"):
        getattr(chain, name).return_value = chain
    chain.not_.like.return_value = chain
    sb = MagicMock()
    sb.schema.return_value = chain
    return sb, chain


def _row(**extra):
    return {
        "id": "key-1",
        "organisation_id": "org-1",
        "scopes": ["read", "promote"],
        "revoked_at": None,
        "key_vault_id": None,
        "key_hash": hashlib.sha256(RAW_KEY.encode()).hexdigest(),
        **extra,
    }


async def test_resolve_api_key_sets_prompt_ids():
    sb, _ = _sb(_row(allowed_prompt_ids=[P1]))
    ctx = await resolve_api_key(RAW_KEY, sb)
    assert ctx.prompt_ids == [P1]
    assert "promote" in ctx.scopes


async def test_resolve_api_key_null_allowlist_is_none():
    sb, _ = _sb(_row(allowed_prompt_ids=None))
    assert (await resolve_api_key(RAW_KEY, sb)).prompt_ids is None


async def test_resolve_api_key_row_without_the_column_is_none():
    sb, _ = _sb(_row())  # e.g. a row from before the migration
    assert (await resolve_api_key(RAW_KEY, sb)).prompt_ids is None


async def test_resolve_api_key_selects_allowed_prompt_ids():
    sb, chain = _sb(_row(allowed_prompt_ids=None))
    await resolve_api_key(RAW_KEY, sb)
    selected = " ".join(str(c.args[0]) for c in chain.select.call_args_list)
    assert "allowed_prompt_ids" in selected


def test_api_key_context_defaults_to_no_allowlist():
    assert ApiKeyContext(org_id="o", api_key_id="k", scopes=[]).prompt_ids is None


# -------------------------------------------------------------------- creation
class FakeDb:
    """Records inserts; applies eq / is_ / in_ filters; rpc returns a vault id."""

    def __init__(self, prompts, users=None):
        self.tables = {"prompts": prompts, "users": users or [{"id": "u1", "supabase_auth_id": "auth-1"}], "api_keys": []}
        self.inserted = []
        self._reset()

    def _reset(self):
        self.table, self.filters, self.cols, self.pending_insert = None, [], None, None

    def schema(self, _):
        return self

    def from_(self, table):
        self._reset()
        self.table = table
        return self

    def select(self, cols):
        self.cols = [c.strip() for c in cols.split(",")]
        return self

    def eq(self, k, v):
        self.filters.append(("eq", k, v))
        return self

    def is_(self, k, v):
        self.filters.append(("is", k, v))
        return self

    def in_(self, k, vs):
        self.filters.append(("in", k, list(vs)))
        return self

    def order(self, *a, **k):
        return self

    def insert(self, record):
        self.pending_insert = record
        self.inserted.append((self.table, record))
        return self

    def rpc(self, name, args):
        self._rpc = SimpleNamespace(execute=lambda: SimpleNamespace(data="vault-1"))
        return self._rpc

    def _matches(self, row):
        for kind, k, v in self.filters:
            if kind == "eq" and row.get(k) != v:
                return False
            if kind == "is" and v == "null" and row.get(k) is not None:
                return False
            if kind == "in" and row.get(k) not in v:
                return False
        return True

    def execute(self):
        if self.pending_insert is not None:
            row = {"id": "new-key", "created_at": "2026-11-30", **self.pending_insert}
            return SimpleNamespace(data=[{c: row.get(c) for c in self.cols}] if self.cols else [row])
        rows = [r for r in self.tables.get(self.table, []) if self._matches(r)]
        if self.cols:
            rows = [{c: r.get(c) for c in self.cols} for r in rows]
        return SimpleNamespace(data=rows)


@pytest.fixture
def db(mocker):
    fake = FakeDb(prompts=[
        {"id": P1, "organisation_id": "org-1", "deleted_at": None},
        {"id": P2, "organisation_id": "org-1", "deleted_at": None},
        {"id": FOREIGN, "organisation_id": "org-2", "deleted_at": None},
    ])
    mocker.patch("app.routes.dashboard.keys._service_client", return_value=fake)
    mocker.patch("app.routes.dashboard.keys.record_audit_event")
    app.dependency_overrides[get_user_context] = lambda: ADMIN
    yield fake
    app.dependency_overrides.clear()


def _create(body):
    return TestClient(app).post("/dashboard/keys", json=body)


def _api_key_inserts(db):
    return [rec for table, rec in db.inserted if table == "api_keys"]


def test_create_key_rejects_unknown_scope(db):
    r = _create({"name": "k", "scopes": ["read", "bogus"]})
    assert r.status_code == 400
    assert _api_key_inserts(db) == []


def test_create_key_accepts_promote_scope_without_allowlist(db):
    r = _create({"name": "ci", "scopes": ["read", "promote"]})
    assert r.status_code == 201
    assert _api_key_inserts(db)[0]["allowed_prompt_ids"] is None


def test_create_key_accepts_promote_scope_and_allowlist(db):
    r = _create({"name": "ci", "scopes": ["read", "promote"], "allowed_prompt_ids": [P1]})
    assert r.status_code == 201
    assert _api_key_inserts(db)[0]["allowed_prompt_ids"] == [P1]
    assert r.json()["allowed_prompt_ids"] == [P1]
    assert r.json()["raw_key"].startswith("lx_live_")


def test_create_key_rejects_foreign_prompt_id(db):
    r = _create({"name": "ci", "scopes": ["promote"], "allowed_prompt_ids": [P1, FOREIGN]})
    assert r.status_code == 400
    assert _api_key_inserts(db) == []


def test_create_key_rejects_unknown_prompt_id(db):
    r = _create({"name": "ci", "scopes": ["promote"], "allowed_prompt_ids": ["33333333-3333-3333-3333-333333333333"]})
    assert r.status_code == 400
    assert _api_key_inserts(db) == []


def test_create_key_rejects_empty_allowlist(db):
    r = _create({"name": "ci", "scopes": ["promote"], "allowed_prompt_ids": []})
    assert r.status_code == 400
    assert _api_key_inserts(db) == []


@pytest.mark.parametrize("scopes", [["read"], ["read", "write", "promote"], ["admin", "promote"]])
def test_create_key_allowlist_requires_promote_and_forbids_write_admin(db, scopes):
    """The allowlist is enforced only on promotion routes, so it must not give a false sense
    of restriction to keys that can write or administer."""
    r = _create({"name": "ci", "scopes": scopes, "allowed_prompt_ids": [P1]})
    assert r.status_code == 400
    assert _api_key_inserts(db) == []


def test_create_key_dedupes_allowlist(db):
    r = _create({"name": "ci", "scopes": ["promote"], "allowed_prompt_ids": [P1, P1, P2]})
    assert r.status_code == 201
    assert sorted(_api_key_inserts(db)[0]["allowed_prompt_ids"]) == [P1, P2]


def test_create_key_rejects_malformed_prompt_id(db):
    r = _create({"name": "ci", "scopes": ["promote"], "allowed_prompt_ids": ["not-a-uuid"]})
    assert r.status_code in (400, 422)
    assert _api_key_inserts(db) == []


def test_create_key_audit_includes_allowlist(mocker, db):
    audit = mocker.patch("app.routes.dashboard.keys.record_audit_event")
    _create({"name": "ci", "scopes": ["promote"], "allowed_prompt_ids": [P1]})
    assert audit.call_args.kwargs["after"]["allowed_prompt_ids"] == [P1]


def test_list_keys_returns_allowed_prompt_ids(mocker):
    fake = FakeDb(prompts=[])
    fake.tables["api_keys"] = [{
        "id": "k1", "name": "ci", "key_prefix": "lx_live_abc", "scopes": ["promote"],
        "allowed_prompt_ids": [P1], "created_at": "x", "revoked_at": None,
        "byok_provider": None, "organisation_id": "org-1",
    }]
    mocker.patch("app.routes.dashboard.keys._service_client", return_value=fake)
    app.dependency_overrides[get_user_context] = lambda: ADMIN
    try:
        r = TestClient(app).get("/dashboard/keys")
    finally:
        app.dependency_overrides.clear()
    assert r.status_code == 200
    assert r.json()["data"][0]["allowed_prompt_ids"] == [P1]
