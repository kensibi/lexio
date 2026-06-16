"""Tests for app/jobs/deliver_webhook.py."""
from __future__ import annotations

import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest


def _mock_db(webhook_data=None):
    m = MagicMock()
    m.schema.return_value = m
    m.from_.return_value = m
    m.select.return_value = m
    m.eq.return_value = m
    m.single.return_value = m
    m.insert.return_value = m
    r = MagicMock()
    r.data = webhook_data
    m.execute.return_value = r
    return m


# ---------------------------------------------------------------------------
# _hmac_sign
# ---------------------------------------------------------------------------

def test_hmac_sign_format():
    from app.jobs.deliver_webhook import _hmac_sign

    result = _hmac_sign("secret", "payload")
    assert result.startswith("sha256=")
    assert len(result) > 10


def test_hmac_sign_deterministic():
    from app.jobs.deliver_webhook import _hmac_sign

    r1 = _hmac_sign("secret", "payload")
    r2 = _hmac_sign("secret", "payload")
    assert r1 == r2


def test_hmac_sign_different_secrets():
    from app.jobs.deliver_webhook import _hmac_sign

    r1 = _hmac_sign("secret1", "payload")
    r2 = _hmac_sign("secret2", "payload")
    assert r1 != r2


# ---------------------------------------------------------------------------
# deliver_webhook
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_deliver_webhook_not_found():
    """If webhook row not found, return error dict."""
    from app.jobs.deliver_webhook import deliver_webhook

    mock_db = _mock_db(webhook_data=None)

    with patch("app.jobs.deliver_webhook._supabase", return_value=mock_db):
        result = await deliver_webhook({}, "nonexistent-id", "test.event", {})

    assert result["error"] == "webhook not found"


@pytest.mark.asyncio
async def test_deliver_webhook_success(httpx_mock):
    """Successful delivery records status=delivered."""
    from app.jobs.deliver_webhook import deliver_webhook
    import httpx

    webhook_row = {"id": "wh-1", "url": "https://example.com/hook", "signing_secret": "supersecret"}

    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.single.return_value = mock_db
    mock_db.insert.return_value = mock_db

    call_count = [0]
    def execute_side():
        call_count[0] += 1
        r = MagicMock()
        r.data = webhook_row if call_count[0] == 1 else None
        return r

    mock_db.execute.side_effect = execute_side

    httpx_mock.add_response(url="https://example.com/hook", status_code=200, json={"ok": True})

    with patch("app.jobs.deliver_webhook._supabase", return_value=mock_db):
        result = await deliver_webhook({}, "wh-1", "test.event", {"key": "val"})

    assert result["status"] == "delivered"
    assert result["response_code"] == 200


@pytest.mark.asyncio
async def test_deliver_webhook_http_failure(httpx_mock):
    """A 4xx response from the target URL → status=failed."""
    from app.jobs.deliver_webhook import deliver_webhook

    webhook_row = {"id": "wh-2", "url": "https://example.com/hook", "signing_secret": "s"}

    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.single.return_value = mock_db
    mock_db.insert.return_value = mock_db

    call_count = [0]
    def execute_side():
        call_count[0] += 1
        r = MagicMock()
        r.data = webhook_row if call_count[0] == 1 else None
        return r

    mock_db.execute.side_effect = execute_side

    httpx_mock.add_response(url="https://example.com/hook", status_code=400)

    with patch("app.jobs.deliver_webhook._supabase", return_value=mock_db):
        result = await deliver_webhook({}, "wh-2", "test.event", {})

    assert result["status"] == "failed"
    assert result["response_code"] == 400


@pytest.mark.asyncio
async def test_deliver_webhook_connection_error():
    """Network error → status=failed, error_message set."""
    from app.jobs.deliver_webhook import deliver_webhook
    import httpx

    webhook_row = {"id": "wh-3", "url": "https://dead.example.com/hook", "signing_secret": "s"}

    mock_db = MagicMock()
    mock_db.schema.return_value = mock_db
    mock_db.from_.return_value = mock_db
    mock_db.select.return_value = mock_db
    mock_db.eq.return_value = mock_db
    mock_db.single.return_value = mock_db
    mock_db.insert.return_value = mock_db

    call_count = [0]
    def execute_side():
        call_count[0] += 1
        r = MagicMock()
        r.data = webhook_row if call_count[0] == 1 else None
        return r

    mock_db.execute.side_effect = execute_side

    with patch("app.jobs.deliver_webhook._supabase", return_value=mock_db), \
         patch("httpx.AsyncClient") as mock_client_cls:
        mock_client = AsyncMock()
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)
        mock_client.post = AsyncMock(side_effect=httpx.ConnectError("Connection refused"))
        mock_client_cls.return_value = mock_client

        result = await deliver_webhook({}, "wh-3", "test.event", {})

    assert result["status"] == "failed"
    assert result["response_code"] == 0
