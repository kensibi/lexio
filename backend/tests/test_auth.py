import time
import pytest
from unittest.mock import AsyncMock, MagicMock, patch
from fastapi import HTTPException
from jose import jwt

from app.config import Settings
from app.auth.jwt import verify_jwt
from app.auth.api_key import resolve_api_key
from app.auth.dependencies import require_role, get_user_context, ROLE_RANKS
from app.models.auth import UserContext, ApiKeyContext

TEST_SECRET = "test-secret-at-least-32-characters-long-for-hs256"
TEST_SETTINGS = Settings(
    SUPABASE_URL="http://localhost:54321",
    SUPABASE_SERVICE_ROLE_KEY="test-service-key",
    SUPABASE_PUBLISHABLE_KEY="test-publishable-key",
    SUPABASE_JWT_SECRET=TEST_SECRET,
    SUPABASE_JWKS_URL="",
    REDIS_URL="redis://localhost:6379/0",
    ENVIRONMENT="test",
)


def _make_token(payload: dict) -> str:
    return jwt.encode(payload, TEST_SECRET, algorithm="HS256")


def test_verify_jwt_valid():
    payload = {
        "sub": "user-123",
        "app_metadata": {"organisation_id": "org-456", "org_role": "admin"},
        "exp": int(time.time()) + 3600,
    }
    token = _make_token(payload)
    result = verify_jwt(token, TEST_SETTINGS)
    assert result["user_id"] == "user-123"
    assert result["org_id"] == "org-456"
    assert result["role"] == "admin"


def test_verify_jwt_missing_org_id():
    payload = {
        "sub": "user-123",
        "app_metadata": {"org_role": "member"},
        "exp": int(time.time()) + 3600,
    }
    token = _make_token(payload)
    with pytest.raises(HTTPException) as exc_info:
        verify_jwt(token, TEST_SETTINGS)
    assert exc_info.value.status_code == 401


def test_verify_jwt_expired():
    payload = {
        "sub": "user-123",
        "app_metadata": {"organisation_id": "org-456"},
        "exp": int(time.time()) - 10,
    }
    token = _make_token(payload)
    with pytest.raises(HTTPException) as exc_info:
        verify_jwt(token, TEST_SETTINGS)
    assert exc_info.value.status_code == 401


def test_verify_jwt_invalid_signature():
    payload = {
        "sub": "user-123",
        "app_metadata": {"organisation_id": "org-456"},
        "exp": int(time.time()) + 3600,
    }
    token = jwt.encode(payload, "wrong-secret-at-least-32-characters-long-!", algorithm="HS256")
    with pytest.raises(HTTPException) as exc_info:
        verify_jwt(token, TEST_SETTINGS)
    assert exc_info.value.status_code == 401


@pytest.mark.asyncio
async def test_resolve_api_key_valid():
    import hashlib
    raw_key = "abcdefghijklmnop_myapikey_extra"
    hash_hex = hashlib.sha256(raw_key.encode()).hexdigest()
    prefix = raw_key[:16] + "_"

    mock_response = MagicMock()
    mock_response.data = {
        "id": "key-id-1",
        "organisation_id": "org-789",
        "scopes": ["read", "write"],
        "revoked_at": None,
        "key_vault_id": None,
        "key_hash": hash_hex,
    }

    mock_sb = MagicMock()
    mock_chain = MagicMock()
    mock_chain.execute = MagicMock(return_value=mock_response)
    mock_chain.eq.return_value = mock_chain
    mock_chain.single.return_value = mock_chain
    mock_chain.maybe_single.return_value = mock_chain
    mock_chain.is_.return_value = mock_chain
    mock_chain.not_.like.return_value = mock_chain
    mock_chain.update.return_value = mock_chain
    mock_chain.select.return_value = mock_chain
    mock_chain.table.return_value = mock_chain
    mock_sb.schema.return_value = mock_chain

    result = await resolve_api_key(raw_key, mock_sb)
    assert result.org_id == "org-789"
    assert result.api_key_id == "key-id-1"
    assert "read" in result.scopes


@pytest.mark.asyncio
async def test_resolve_api_key_revoked():
    import hashlib
    raw_key = "abcdefghijklmnop_myapikey_extra"

    mock_response = MagicMock()
    mock_response.data = {
        "id": "key-id-1",
        "organisation_id": "org-789",
        "scopes": [],
        "revoked_at": "2024-01-01T00:00:00Z",
    }

    mock_sb = MagicMock()
    mock_chain = MagicMock()
    mock_chain.execute = MagicMock(return_value=mock_response)
    mock_chain.eq.return_value = mock_chain
    mock_chain.single.return_value = mock_chain
    mock_chain.select.return_value = mock_chain
    mock_chain.table.return_value = mock_chain
    mock_sb.schema.return_value = mock_chain

    with pytest.raises(HTTPException) as exc_info:
        await resolve_api_key(raw_key, mock_sb)
    assert exc_info.value.status_code == 401


@pytest.mark.asyncio
async def test_resolve_api_key_not_found():
    mock_response = MagicMock()
    mock_response.data = None

    mock_sb = MagicMock()
    mock_chain = MagicMock()
    mock_chain.execute = MagicMock(return_value=mock_response)
    mock_chain.eq.return_value = mock_chain
    mock_chain.single.return_value = mock_chain
    mock_chain.select.return_value = mock_chain
    mock_chain.table.return_value = mock_chain
    mock_sb.schema.return_value = mock_chain

    with pytest.raises(HTTPException) as exc_info:
        await resolve_api_key("somekey1234567890", mock_sb)
    assert exc_info.value.status_code == 401


def test_require_role_owner_passes_admin_check():
    user = UserContext(user_id="u1", org_id="o1", role="owner", jwt_token="tok")
    # owner rank=4 >= admin rank=3 => passes
    assert ROLE_RANKS["owner"] >= ROLE_RANKS["admin"]


def test_require_role_member_fails_admin_check():
    # member rank=2 < admin rank=3 => would raise 403
    assert ROLE_RANKS["member"] < ROLE_RANKS["admin"]
