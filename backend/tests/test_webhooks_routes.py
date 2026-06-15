"""Tests for dashboard webhook routes."""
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


def _mock_db(data=None, single_data=None):
    mock = MagicMock()
    exec_result = MagicMock()
    exec_result.data = data

    single_exec = MagicMock()
    single_exec.data = single_data

    mock.schema.return_value = mock
    mock.from_.return_value = mock
    mock.select.return_value = mock
    mock.eq.return_value = mock
    mock.order.return_value = mock
    mock.insert.return_value = mock
    mock.delete.return_value = mock
    mock.maybe_single.return_value = mock
    mock.execute.return_value = exec_result
    return mock


def test_list_webhooks_returns_data():
    from app.auth.dependencies import get_user_context

    rows = [{"id": "wh-1", "url": "https://example.com", "events": ["test.run"], "created_at": "2024-01-01"}]
    mock_db = _mock_db(data=rows)

    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.webhooks._service_client", return_value=mock_db):
        client = TestClient(app)
        resp = client.get("/dashboard/webhooks")

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    body = resp.json()
    assert "data" in body
    assert body["data"][0]["id"] == "wh-1"


def test_create_webhook_returns_signing_secret():
    from app.auth.dependencies import get_user_context, require_role

    new_wh = {"id": "wh-2", "url": "https://example.com/hook", "events": ["test.run"], "created_at": "2024-01-01"}
    mock_db = _mock_db(data=[new_wh])

    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.webhooks._service_client", return_value=mock_db):
        client = TestClient(app)
        resp = client.post("/dashboard/webhooks", json={"url": "https://example.com/hook", "events": ["test.run"]})

    app.dependency_overrides.clear()
    assert resp.status_code == 201
    body = resp.json()
    assert "signing_secret" in body
    assert len(body["signing_secret"]) == 64  # secrets.token_hex(32)


def test_create_webhook_requires_admin():
    from app.auth.dependencies import get_user_context

    app.dependency_overrides[get_user_context] = lambda: MEMBER_CTX
    client = TestClient(app)
    resp = client.post("/dashboard/webhooks", json={"url": "https://x.com", "events": []})
    app.dependency_overrides.clear()
    assert resp.status_code == 403


def test_delete_webhook_not_found():
    from app.auth.dependencies import get_user_context

    mock_db = _mock_db(data=None)
    mock_db.maybe_single.return_value = mock_db
    no_data_exec = MagicMock()
    no_data_exec.data = None
    mock_db.execute.return_value = no_data_exec

    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.webhooks._service_client", return_value=mock_db):
        client = TestClient(app)
        resp = client.delete("/dashboard/webhooks/nonexistent")

    app.dependency_overrides.clear()
    assert resp.status_code == 404


def test_delete_webhook_success():
    from app.auth.dependencies import get_user_context

    mock = MagicMock()
    mock.schema.return_value = mock
    mock.from_.return_value = mock
    mock.select.return_value = mock
    mock.eq.return_value = mock
    mock.delete.return_value = mock
    mock.maybe_single.return_value = mock

    found_exec = MagicMock()
    found_exec.data = {"id": "wh-3"}
    del_exec = MagicMock()
    del_exec.data = None

    call_count = [0]
    def side_effect():
        call_count[0] += 1
        return found_exec if call_count[0] == 1 else del_exec

    mock.execute.side_effect = side_effect

    app.dependency_overrides[get_user_context] = lambda: ADMIN_CTX
    with patch("app.routes.dashboard.webhooks._service_client", return_value=mock):
        client = TestClient(app)
        resp = client.delete("/dashboard/webhooks/wh-3")

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    assert resp.json()["deleted"] == "wh-3"
