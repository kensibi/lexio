import hashlib
import time
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException
from jose import jwt

from app import tracing
from app.auth.api_key import resolve_api_key
from app.auth.dependencies import get_any_context, get_user_context
from app.config import Settings
from app.tracing import current_trace, start_trace

SECRET = "test-secret-at-least-32-characters-long-for-hs256"
SETTINGS = Settings(
    SUPABASE_URL="http://localhost:54321",
    SUPABASE_SERVICE_ROLE_KEY="test-service-key",
    SUPABASE_PUBLISHABLE_KEY="test-publishable-key",
    SUPABASE_JWT_SECRET=SECRET,
    SUPABASE_JWKS_URL="",
    REDIS_URL="redis://localhost:6379/0",
    ENVIRONMENT="test",
)
RAW_KEY = "lx_live_abcdef0123456789_myapikey_extra"  # a Lexio key: only these have a prefix recorded


@pytest.fixture(autouse=True)
def _clear_trace():
    tracing._current.set(None)
    yield
    tracing._current.set(None)


def _sb(data):
    response = MagicMock()
    response.data = data
    chain = MagicMock()
    chain.execute = MagicMock(return_value=response)
    for name in ("eq", "single", "maybe_single", "is_", "update", "select", "table"):
        getattr(chain, name).return_value = chain
    chain.not_.like.return_value = chain
    sb = MagicMock()
    sb.schema.return_value = chain
    return sb


def _key_row(hash_hex):
    return {
        "id": "key-id-1",
        "organisation_id": "org-789",
        "scopes": ["read"],
        "revoked_at": None,
        "key_vault_id": None,
        "key_hash": hash_hex,
    }


def _token():
    payload = {
        "sub": "user-123",
        "app_metadata": {"organisation_id": "org-456", "org_role": "admin"},
        "exp": int(time.time()) + 3600,
    }
    return jwt.encode(payload, SECRET, algorithm="HS256")


async def test_resolve_api_key_sets_trace_actor():
    start_trace("r1")
    await resolve_api_key(RAW_KEY, _sb(_key_row(hashlib.sha256(RAW_KEY.encode()).hexdigest())))
    t = current_trace()
    assert (t.org_id, t.actor_type, t.actor_id, t.api_key_id) == ("org-789", "api_key", "key-id-1", "key-id-1")
    assert t.key_prefix == RAW_KEY[:16]
    assert RAW_KEY not in repr(t)


async def test_resolve_api_key_unknown_key_records_prefix_only():
    start_trace("r2")
    with pytest.raises(HTTPException) as exc:
        await resolve_api_key(RAW_KEY, _sb(None))
    assert exc.value.status_code == 401
    t = current_trace()
    assert t.org_id is None and t.actor_type is None
    assert t.key_prefix == RAW_KEY[:16]
    assert t.error_code == "invalid_api_key"


async def test_resolve_api_key_bad_hash_records_prefix_only():
    start_trace("r3")
    with pytest.raises(HTTPException):
        await resolve_api_key(RAW_KEY, _sb(_key_row("0" * 64)))
    t = current_trace()
    assert t.org_id is None
    assert t.key_prefix == RAW_KEY[:16]
    assert t.error_code == "invalid_api_key"


def test_get_user_context_sets_trace_actor():
    start_trace("r4")
    request = MagicMock()
    request.headers = {"Authorization": f"Bearer {_token()}"}
    get_user_context(request, SETTINGS)
    t = current_trace()
    assert (t.org_id, t.actor_type, t.actor_id) == ("org-456", "user", "user-123")
    assert t.key_prefix is None


async def test_get_any_context_jwt_sets_trace_actor(mocker):
    mocker.patch("app.auth.dependencies.get_settings", return_value=SETTINGS)
    start_trace("r5")
    await get_any_context(x_api_key=None, authorization=f"Bearer {_token()}")
    t = current_trace()
    assert (t.org_id, t.actor_type, t.actor_id) == ("org-456", "user", "user-123")


async def test_get_any_context_api_key_path_sets_trace_actor(mocker):
    mocker.patch("app.auth.dependencies.get_settings", return_value=SETTINGS)
    mocker.patch(
        "app.auth.dependencies.get_service_client",
        return_value=_sb(_key_row(hashlib.sha256(RAW_KEY.encode()).hexdigest())),
    )
    start_trace("r6")
    await get_any_context(x_api_key=RAW_KEY, authorization=None)
    assert current_trace().actor_type == "api_key"
