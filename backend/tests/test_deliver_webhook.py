"""deliver_webhook: signing, retries, SSRF guard, delivery log."""
from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import socket

import httpx
import pytest

from app.jobs.deliver_webhook import WebhookDeliveryFailed, deliver_webhook
from tests.fakes import FakeDb

HOOK = {"id": "h1", "url": "https://hooks.example.com/lexio", "signing_secret": "s3cret", "is_active": True}
PAYLOAD = {"prompt_id": "p1", "slug": "greet", "action": "promote", "from_version": 1, "to_version": 2}
PUBLIC = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))]


def fake_getaddrinfo(host, port, *args, **kwargs):
    """Like the real resolver: an IP literal resolves to itself, any name to a public address."""
    try:
        ipaddress.ip_address(host)
    except ValueError:
        return PUBLIC
    family = socket.AF_INET6 if ":" in host else socket.AF_INET
    return [(family, socket.SOCK_STREAM, 6, "", (host, port))]


@pytest.fixture
def db(mocker):
    fake = FakeDb({"webhooks": [dict(HOOK)], "webhook_deliveries": []})
    mocker.patch("app.jobs.deliver_webhook._supabase", return_value=fake)
    mocker.patch("app.services.url_guard.socket.getaddrinfo", side_effect=fake_getaddrinfo)
    return fake


def http(mocker, handler):
    """Route the job's httpx.AsyncClient through a MockTransport; returns the request log."""
    seen: list[httpx.Request] = []
    real = httpx.AsyncClient

    def respond(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    mocker.patch("app.jobs.deliver_webhook.httpx.AsyncClient", lambda **kw: real(transport=httpx.MockTransport(respond), **kw))
    return seen


def ctx(count=1, max_=5):
    return {"delivery": {"count": count, "max": max_}}


async def test_success_posts_signed_body_and_logs_a_delivered_row(db, mocker):
    seen = http(mocker, lambda r: httpx.Response(200))
    out = await deliver_webhook(ctx(), "h1", "prompt.stable.updated", dict(PAYLOAD))
    assert out["status"] == "delivered" and out["response_status"] == 200

    request = seen[0]
    body = request.content.decode()
    ts = request.headers["X-Lexio-Timestamp"]
    expected = "sha256=" + hmac.new(b"s3cret", f"{ts}.{body}".encode(), hashlib.sha256).hexdigest()
    assert request.headers["X-Lexio-Signature"] == expected
    assert request.headers["X-Lexio-Event"] == "prompt.stable.updated"
    assert request.headers["X-Lexio-Delivery"]
    assert abs(int(ts) - __import__("time").time()) < 5
    parsed = json.loads(body)
    assert parsed["event"] == "prompt.stable.updated" and parsed["data"] == PAYLOAD and "timestamp" in parsed
    assert set(parsed) == {"event", "data", "timestamp"}

    (row,) = db.tables["webhook_deliveries"]  # real column names only
    assert row["webhook_id"] == "h1" and row["response_status"] == 200 and row["attempt_number"] == 1
    assert row["delivered_at"] and not row.get("failed_at")
    assert set(row) <= {"webhook_id", "event_type", "payload", "response_status", "latency_ms",
                        "attempt_number", "delivered_at", "failed_at", "error_message", "created_at"}
    assert db.upserts == [] and any(t == "webhooks" for t, _ in db.updates)  # last_triggered_at refreshed


async def test_server_error_before_last_attempt_raises_so_the_queue_retries(db, mocker):
    http(mocker, lambda r: httpx.Response(500))
    with pytest.raises(WebhookDeliveryFailed):
        await deliver_webhook(ctx(count=1, max_=5), "h1", "prompt.stable.updated", dict(PAYLOAD))
    (row,) = db.tables["webhook_deliveries"]
    assert row["failed_at"] and row["response_status"] == 500 and row["attempt_number"] == 1


async def test_server_error_on_the_last_attempt_returns_failed_without_raising(db, mocker):
    http(mocker, lambda r: httpx.Response(503))
    out = await deliver_webhook(ctx(count=5, max_=5), "h1", "prompt.stable.updated", dict(PAYLOAD))
    assert out["status"] == "failed"
    assert db.tables["webhook_deliveries"][0]["attempt_number"] == 5


@pytest.mark.parametrize("status", [408, 429])
async def test_retryable_client_errors_raise(db, mocker, status):
    http(mocker, lambda r: httpx.Response(status))
    with pytest.raises(WebhookDeliveryFailed):
        await deliver_webhook(ctx(), "h1", "prompt.stable.updated", dict(PAYLOAD))


@pytest.mark.parametrize("status", [400, 401, 404, 410])
async def test_permanent_client_errors_do_not_retry(db, mocker, status):
    seen = http(mocker, lambda r: httpx.Response(status))
    out = await deliver_webhook(ctx(count=1, max_=5), "h1", "prompt.stable.updated", dict(PAYLOAD))
    assert out["status"] == "failed" and len(seen) == 1


async def test_network_error_raises_while_attempts_remain(db, mocker):
    def boom(request):
        raise httpx.ConnectError("refused")

    http(mocker, boom)
    with pytest.raises(WebhookDeliveryFailed):
        await deliver_webhook(ctx(), "h1", "prompt.stable.updated", dict(PAYLOAD))
    assert "refused" in db.tables["webhook_deliveries"][0]["error_message"]


async def test_redirects_are_not_followed_and_are_not_retried(db, mocker):
    seen = http(mocker, lambda r: httpx.Response(302, headers={"Location": "https://169.254.169.254/latest/meta-data"}))
    out = await deliver_webhook(ctx(), "h1", "prompt.stable.updated", dict(PAYLOAD))
    assert out["status"] == "failed"
    assert len(seen) == 1  # the Location was never requested


@pytest.mark.parametrize("url", ["https://10.0.0.5/hook", "https://169.254.169.254/x", "http://hooks.example.com/x"])
async def test_unsafe_url_makes_no_request_and_does_not_retry(db, mocker, url):
    db.tables["webhooks"][0]["url"] = url
    seen = http(mocker, lambda r: httpx.Response(200))
    out = await deliver_webhook(ctx(), "h1", "prompt.stable.updated", dict(PAYLOAD))
    assert out["status"] == "failed" and seen == []
    assert db.tables["webhook_deliveries"][0]["failed_at"]


async def test_hostname_resolving_to_a_private_address_is_blocked_at_delivery_time(db, mocker):
    mocker.patch("app.services.url_guard.socket.getaddrinfo",
                 return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.9.9.9", 443))])
    seen = http(mocker, lambda r: httpx.Response(200))
    out = await deliver_webhook(ctx(), "h1", "prompt.stable.updated", dict(PAYLOAD))
    assert out["status"] == "failed" and seen == []


async def test_inactive_webhook_is_skipped(db, mocker):
    db.tables["webhooks"][0]["is_active"] = False
    seen = http(mocker, lambda r: httpx.Response(200))
    out = await deliver_webhook(ctx(), "h1", "prompt.stable.updated", dict(PAYLOAD))
    assert "skipped" in out and seen == [] and db.tables["webhook_deliveries"] == []


async def test_missing_webhook_is_skipped(db, mocker):
    db.tables["webhooks"] = []
    out = await deliver_webhook(ctx(), "h1", "prompt.stable.updated", dict(PAYLOAD))
    assert "skipped" in out


async def test_without_queue_context_a_failure_is_final(db, mocker):
    """Inline/ARQ runs have no delivery counter: one attempt, no raise."""
    http(mocker, lambda r: httpx.Response(500))
    out = await deliver_webhook({}, "h1", "prompt.stable.updated", dict(PAYLOAD))
    assert out["status"] == "failed"


def _queue_message(delivery_count):
    from types import SimpleNamespace

    return SimpleNamespace(
        payload={"job": "deliver_webhook", "request_id": "req-1", "org_id": "org-1",
                 "payload": {"webhook_id": "h1", "event_type": "prompt.stable.updated", "payload": dict(PAYLOAD)}},
        message_id="m1",
        metadata=SimpleNamespace(delivery_count=delivery_count),
    )


async def test_through_the_queue_consumer_a_transient_failure_is_redelivered_then_given_up(db, mocker):
    """Real consumer + real dispatch: attempt 1 asks for a retry, attempt 5 is final."""
    from vercel.queue import RetryAfter

    from app import queue_consumer as qc

    mocker.patch("app.services.request_log.record_request")
    http(mocker, lambda r: httpx.Response(503))
    with pytest.raises(RetryAfter):
        await qc.handle_job(_queue_message(1))
    await qc.handle_job(_queue_message(qc.MAX_DELIVERIES))  # returns normally: no further redelivery
    attempts = [row["attempt_number"] for row in db.tables["webhook_deliveries"]]
    assert attempts == [1, 5]


async def test_through_the_queue_consumer_success_is_acknowledged(db, mocker):
    from app import queue_consumer as qc

    mocker.patch("app.services.request_log.record_request")
    http(mocker, lambda r: httpx.Response(204))
    await qc.handle_job(_queue_message(1))
    assert db.tables["webhook_deliveries"][0]["delivered_at"]


async def test_delivery_log_failure_does_not_mask_the_outcome(db, mocker):
    http(mocker, lambda r: httpx.Response(200))
    mocker.patch.object(db, "insert", side_effect=RuntimeError("log down"))
    out = await deliver_webhook(ctx(), "h1", "prompt.stable.updated", dict(PAYLOAD))
    assert out["status"] == "delivered"
