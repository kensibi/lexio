"""The signed-in user's database client (`_user_client`, role `authenticated`) has no access to the
`private` schema's tables: it may only call SECURITY DEFINER functions (RPCs). Code that reads private
tables must use the service client with an explicit organisation filter.

Migration 20261130120000_close_private_schema_exposure.sql removed that access; these tests keep the
backend from depending on it again.
"""
from __future__ import annotations

import ast
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.auth.dependencies import get_user_context
from app.models.auth import UserContext
from app.routes.dashboard import router as dashboard_router
from tests.fakes import FakeDb

ORG_A, ORG_B = "org-a", "org-b"
P_A = "aaaaaaaa-0000-0000-0000-000000000001"
P_B = "bbbbbbbb-0000-0000-0000-000000000001"

app = FastAPI()
app.include_router(dashboard_router)


class RevokedUserClient:
    """Behaves like the `authenticated` role after the migration: reads on private tables are denied,
    RPCs (SECURITY DEFINER functions) still work and are recorded."""

    def __init__(self, rpc_rows):
        self.rpc_calls = []
        self._rpc_rows = rpc_rows

    def schema(self, _name):
        return self

    def from_(self, table):
        raise PermissionError(f"permission denied for table {table}")

    table = from_

    def rpc(self, name, params):
        self.rpc_calls.append((name, params))
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=self._rpc_rows))


@pytest.fixture(autouse=True)
def _clean():
    yield
    app.dependency_overrides.clear()


def as_user(role="member", org=ORG_A):
    app.dependency_overrides[get_user_context] = lambda: UserContext(user_id="u1", org_id=org, role=role, jwt_token="tok")


def test_create_version_works_when_the_user_client_cannot_read_private_tables(mocker):
    user_db = RevokedUserClient(rpc_rows=[{"id": "v-new", "vault_secret_id": "s1"}])
    service_db = FakeDb({
        "prompts": [{"id": P_A, "organisation_id": ORG_A}],
        "prompt_versions": [{"id": "v1", "prompt_id": P_A}, {"id": "v2", "prompt_id": P_A}],
    })
    mocker.patch("app.routes.dashboard.prompts._user_client", return_value=user_db)
    mocker.patch("app.routes.dashboard.prompts._service_client", return_value=service_db)
    mocker.patch("app.routes.dashboard.prompts.record_audit_event")
    as_user()
    r = TestClient(app).post(f"/dashboard/prompts/{P_A}/versions", json={"user_prompt_template": "Hello {{name}}", "label": "stable"})
    assert r.status_code == 201, r.text
    assert r.json() == {"id": "v-new"}
    (name, params), = user_db.rpc_calls
    assert name == "create_prompt_version_with_vault"
    assert params["p_prompt_id"] == P_A and params["p_version_number"] == 3  # two existing versions + 1


def test_create_version_still_refuses_another_orgs_prompt(mocker):
    user_db = RevokedUserClient(rpc_rows=[{"id": "should-not-happen"}])
    service_db = FakeDb({"prompts": [{"id": P_B, "organisation_id": ORG_B}], "prompt_versions": []})
    mocker.patch("app.routes.dashboard.prompts._user_client", return_value=user_db)
    mocker.patch("app.routes.dashboard.prompts._service_client", return_value=service_db)
    mocker.patch("app.routes.dashboard.prompts.record_audit_event")
    as_user(org=ORG_A)
    r = TestClient(app).post(f"/dashboard/prompts/{P_B}/versions", json={"user_prompt_template": "x"})
    assert r.status_code == 404
    assert user_db.rpc_calls == []  # never reached the database function


# ---- static guard: no route may read a private table through the user's client -----------------
def _user_client_table_reads(path: Path) -> list[str]:
    tree = ast.parse(path.read_text())
    findings: list[str] = []

    for func in [n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]:
        user_vars = {
            t.id
            for node in ast.walk(func)
            if isinstance(node, ast.Assign) and isinstance(node.value, ast.Call)
            and isinstance(node.value.func, ast.Name) and node.value.func.id in ("_user_client", "get_user_client")
            for t in node.targets if isinstance(t, ast.Name)
        }
        for node in ast.walk(func):
            if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in ("from_", "table")):
                continue
            root = node.func
            while isinstance(root, (ast.Attribute, ast.Call)):
                root = root.value if isinstance(root, ast.Attribute) else root.func
            from_user_var = isinstance(root, ast.Name) and root.id in user_vars
            from_inline = any(
                isinstance(sub, ast.Call) and isinstance(sub.func, ast.Name) and sub.func.id in ("_user_client", "get_user_client")
                for sub in ast.walk(node.func)
            )
            if from_user_var or from_inline:
                findings.append(f"{path.name}:{node.lineno} in {func.name}()")
    return findings


def test_no_route_reads_a_table_through_the_user_client():
    root = Path(__file__).resolve().parents[1] / "app"
    findings = [f for p in sorted(root.rglob("*.py")) for f in _user_client_table_reads(p)]
    assert findings == [], (
        "The signed-in user's client has no access to private tables (migration 20261130120000). "
        "Read through the service client with an explicit organisation filter instead: " + "; ".join(findings)
    )


def test_the_static_guard_actually_detects_the_pattern(tmp_path):
    bad = tmp_path / "bad.py"
    bad.write_text(
        "def handler(ctx):\n"
        "    db = _user_client(ctx.jwt_token)\n"
        "    return db.schema('private').from_('prompts').select('id').execute()\n"
        "def inline(ctx):\n"
        "    return _user_client(ctx.jwt_token).schema('private').from_('x').execute()\n"
        "def fine(ctx):\n"
        "    db = _user_client(ctx.jwt_token)\n"
        "    return db.schema('api').rpc('create_prompt', {}).execute()\n"
    )
    found = _user_client_table_reads(bad)
    assert len(found) == 2 and all("fine" not in f for f in found)
