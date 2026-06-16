"""Tests for app/auth/dependencies.py — get_user_context, get_api_key_context, get_any_context."""
from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from app.models.auth import UserContext, ApiKeyContext


def _make_settings():
    from app.config import Settings
    return Settings(
        SUPABASE_URL="http://localhost:54321",
        SUPABASE_SERVICE_ROLE_KEY="svc",
        SUPABASE_ANON_KEY="anon",
        SUPABASE_JWT_SECRET="test-secret-at-least-32-characters-long",
        REDIS_URL="redis://localhost:6379/0",
    )


# ---------------------------------------------------------------------------
# _service_client
# ---------------------------------------------------------------------------

def test_service_client_returns_supabase_client():
    from app.auth.dependencies import _service_client

    with patch("supabase.create_client") as mock_create, \
         patch("app.auth.dependencies.get_settings", return_value=_make_settings()):
        mock_create.return_value = MagicMock()
        _service_client()
        mock_create.assert_called_once()


# ---------------------------------------------------------------------------
# _user_client
# ---------------------------------------------------------------------------

def test_user_client_sets_auth():
    from app.auth.dependencies import _user_client

    mock_client = MagicMock()
    with patch("supabase.create_client", return_value=mock_client), \
         patch("app.auth.dependencies.get_settings", return_value=_make_settings()):
        result = _user_client("test-token")
        mock_client.postgrest.auth.assert_called_once_with("test-token")


# ---------------------------------------------------------------------------
# get_user_context
# ---------------------------------------------------------------------------

def test_get_user_context_missing_auth_header():
    from app.auth.dependencies import get_user_context
    import fastapi

    # Build minimal fake request with no Authorization header
    app = FastAPI()

    @app.get("/test")
    def route(ctx=fastapi.Depends(get_user_context)):
        return {"ok": True}

    from app.config import get_settings
    app.dependency_overrides[get_settings] = _make_settings

    client = TestClient(app)
    resp = client.get("/test")  # no Authorization header
    assert resp.status_code == 401
    assert "Missing authorization header" in resp.json()["detail"]


def test_get_user_context_valid_token():
    from app.auth.dependencies import get_user_context
    import fastapi

    claims = {"user_id": "usr-1", "org_id": "org-1", "role": "admin"}
    app = FastAPI()

    @app.get("/test")
    def route(ctx=fastapi.Depends(get_user_context)):
        return {"user_id": ctx.user_id}

    from app.config import get_settings
    app.dependency_overrides[get_settings] = _make_settings

    with patch("app.auth.dependencies.verify_jwt", return_value=claims):
        client = TestClient(app)
        resp = client.get("/test", headers={"Authorization": "Bearer validtoken"})

    assert resp.status_code == 200
    assert resp.json()["user_id"] == "usr-1"


# ---------------------------------------------------------------------------
# get_api_key_context
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_get_api_key_context_uses_x_api_key():
    from app.auth.dependencies import get_api_key_context

    expected_ctx = ApiKeyContext(org_id="org-1", api_key_id="key-1", scopes=["read"])

    with patch("app.auth.dependencies.get_service_client"), \
         patch("app.auth.dependencies.get_settings", return_value=_make_settings()), \
         patch("app.auth.dependencies.resolve_api_key", new=AsyncMock(return_value=expected_ctx)):

        scope = MagicMock()
        scope.receive = AsyncMock(return_value={"type": "http.request", "body": b""})
        request = Request(scope={"type": "http", "method": "GET", "path": "/", "headers": [(b"x-api-key", b"lx_live_key")]})

        result = await get_api_key_context(request, _make_settings())

    assert result.org_id == "org-1"


@pytest.mark.asyncio
async def test_get_api_key_context_uses_bearer_fallback():
    from app.auth.dependencies import get_api_key_context

    expected_ctx = ApiKeyContext(org_id="org-2", api_key_id="key-2", scopes=["read", "write"])

    with patch("app.auth.dependencies.get_service_client"), \
         patch("app.auth.dependencies.get_settings", return_value=_make_settings()), \
         patch("app.auth.dependencies.resolve_api_key", new=AsyncMock(return_value=expected_ctx)):

        request = Request(scope={
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": [(b"authorization", b"Bearer lx_live_bearerkey")],
        })

        result = await get_api_key_context(request, _make_settings())

    assert result.org_id == "org-2"


@pytest.mark.asyncio
async def test_get_api_key_context_missing_key():
    from app.auth.dependencies import get_api_key_context
    from fastapi import HTTPException

    request = Request(scope={
        "type": "http",
        "method": "GET",
        "path": "/",
        "headers": [],
    })

    with pytest.raises(HTTPException) as exc_info:
        await get_api_key_context(request, _make_settings())

    assert exc_info.value.status_code == 401
    assert "Missing API key" in exc_info.value.detail


# ---------------------------------------------------------------------------
# get_any_context
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_get_any_context_api_key_wins():
    from app.auth.dependencies import get_any_context

    expected_ctx = ApiKeyContext(org_id="org-3", api_key_id="key-3", scopes=["read"])

    with patch("app.auth.dependencies.get_service_client"), \
         patch("app.auth.dependencies.get_settings", return_value=_make_settings()), \
         patch("app.auth.dependencies.resolve_api_key", new=AsyncMock(return_value=expected_ctx)):
        result = await get_any_context(x_api_key="lx_live_mykey", authorization=None)

    assert result.org_id == "org-3"


@pytest.mark.asyncio
async def test_get_any_context_jwt_fallback():
    from app.auth.dependencies import get_any_context

    claims = {"user_id": "usr-9", "org_id": "org-9", "role": "member"}

    with patch("app.auth.dependencies.get_settings", return_value=_make_settings()), \
         patch("app.auth.dependencies.verify_jwt", return_value=claims):
        result = await get_any_context(x_api_key=None, authorization="Bearer jwt-tok")

    assert isinstance(result, UserContext)
    assert result.user_id == "usr-9"


@pytest.mark.asyncio
async def test_get_any_context_no_credentials():
    from app.auth.dependencies import get_any_context
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc_info:
        await get_any_context(x_api_key=None, authorization=None)

    assert exc_info.value.status_code == 401


# ---------------------------------------------------------------------------
# require_role
# ---------------------------------------------------------------------------

def test_require_role_minimum_rank():
    from app.auth.dependencies import require_role
    from fastapi import HTTPException

    # "admin" role should pass when minimum is "member"
    admin_ctx = UserContext(user_id="u", org_id="o", role="admin", jwt_token="t")
    dep = require_role("member")
    assert dep(admin_ctx) == admin_ctx


def test_require_role_insufficient_rank():
    from app.auth.dependencies import require_role
    from fastapi import HTTPException

    member_ctx = UserContext(user_id="u", org_id="o", role="member", jwt_token="t")
    dep = require_role("admin")

    with pytest.raises(HTTPException) as exc_info:
        dep(member_ctx)

    assert exc_info.value.status_code == 403


def test_require_role_multiple_allowed():
    from app.auth.dependencies import require_role
    from fastapi import HTTPException

    admin_ctx = UserContext(user_id="u", org_id="o", role="admin", jwt_token="t")
    dep = require_role("owner", "admin")  # multiple → must be one of these
    assert dep(admin_ctx) == admin_ctx


def test_require_role_multiple_rejected():
    from app.auth.dependencies import require_role
    from fastapi import HTTPException

    member_ctx = UserContext(user_id="u", org_id="o", role="member", jwt_token="t")
    dep = require_role("owner", "admin")

    with pytest.raises(HTTPException) as exc_info:
        dep(member_ctx)

    assert exc_info.value.status_code == 403
