"""Job: deliver_webhook.

POSTs one event to a customer's webhook URL.

  * Signed: ``X-Lexio-Signature: sha256=<hmac(secret, f"{timestamp}.{body}")>`` with
    ``X-Lexio-Timestamp`` (unix seconds), so receivers can reject replays.
  * The URL is checked against ``assert_public_https_url`` at delivery time and
    redirects are never followed.
  * Every attempt is logged to ``private.webhook_deliveries``.
  * Retries ride on the queue consumer: while attempts remain, a transient failure
    (network error, 5xx, 408, 429) raises ``WebhookDeliveryFailed`` and the
    consumer redelivers with backoff. Permanent failures (other 4xx, redirects,
    unsafe URL) and the last attempt return ``{"status": "failed"}`` instead.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import time
import uuid
from datetime import datetime, timezone
from typing import Any

import anyio
import httpx
from supabase import create_client

from app.config import get_settings
from app.services.url_guard import UnsafeUrl, assert_public_https_url

logger = logging.getLogger(__name__)

TIMEOUT_S = 10
MAX_ATTEMPT_NUMBER = 5  # webhook_deliveries.attempt_number CHECK (1..5)
TRANSIENT_STATUSES = {408, 429}


class WebhookDeliveryFailed(Exception):
    """A transient failure with attempts remaining: let the queue redeliver."""


def _supabase():
    s = get_settings()
    return create_client(s.SUPABASE_URL, s.SUPABASE_SERVICE_ROLE_KEY)


def _sign(secret: str, timestamp: str, body: str) -> str:
    return "sha256=" + hmac.new(secret.encode(), f"{timestamp}.{body}".encode(), hashlib.sha256).hexdigest()


def _log_attempt(db, webhook_id: str, event_type: str, payload: dict, *, attempt: int, status: int | None,
                 latency_ms: int, error: str | None) -> None:
    now = datetime.now(timezone.utc).isoformat()
    delivered = error is None
    try:
        db.schema("private").from_("webhook_deliveries").insert({
            "webhook_id": webhook_id,
            "event_type": event_type,
            "payload": payload,
            "response_status": status,
            "latency_ms": latency_ms,
            "attempt_number": attempt,
            "delivered_at": now if delivered else None,
            "failed_at": None if delivered else now,
            "error_message": error[:500] if error else None,
        }).execute()
        if delivered:
            db.schema("private").from_("webhooks").update({"last_triggered_at": now}).eq("id", webhook_id).execute()
    except Exception as exc:  # noqa: BLE001 - a logging failure must not change the outcome
        logger.warning("could not log webhook delivery for %s: %r", webhook_id, exc)


async def deliver_webhook(ctx: dict, webhook_id: str, event_type: str, payload: dict[str, Any]) -> dict[str, Any]:
    delivery = ctx.get("delivery") or {"count": 1, "max": 1}
    attempt = max(1, min(int(delivery["count"]), MAX_ATTEMPT_NUMBER))
    attempts_remain = int(delivery["count"]) < int(delivery["max"])

    db = _supabase()
    rows = (
        db.schema("private").from_("webhooks")
        .select("id, url, signing_secret, is_active")
        .eq("id", webhook_id).limit(1).execute().data
        or []
    )
    if not rows or not rows[0].get("is_active"):
        return {"skipped": "webhook not found or inactive", "webhook_id": webhook_id}
    hook = rows[0]

    started = time.monotonic()
    status: int | None = None
    error: str | None = None
    transient = False

    try:
        await anyio.to_thread.run_sync(assert_public_https_url, hook["url"])
    except UnsafeUrl as exc:
        error = f"blocked: {exc}"
    else:
        body = json.dumps(
            {"event": event_type, "data": payload, "timestamp": datetime.now(timezone.utc).isoformat()},
            separators=(",", ":"),
        )
        timestamp = str(int(time.time()))
        headers = {
            "Content-Type": "application/json",
            "User-Agent": "Lexio-Webhooks/1",
            "X-Lexio-Event": event_type,
            "X-Lexio-Delivery": str(uuid.uuid4()),
            "X-Lexio-Timestamp": timestamp,
            "X-Lexio-Signature": _sign(hook["signing_secret"], timestamp, body),
        }
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT_S, follow_redirects=False) as client:
                response = await client.post(hook["url"], content=body, headers=headers)
            status = response.status_code
            if not 200 <= status < 300:
                error = f"HTTP {status}"
                transient = status >= 500 or status in TRANSIENT_STATUSES
        except httpx.HTTPError as exc:
            error = f"{type(exc).__name__}: {exc}"
            transient = True

    _log_attempt(db, webhook_id, event_type, payload, attempt=attempt, status=status,
                 latency_ms=int((time.monotonic() - started) * 1000), error=error)

    if error is None:
        return {"webhook_id": webhook_id, "status": "delivered", "response_status": status}
    if transient and attempts_remain:
        raise WebhookDeliveryFailed(error)
    return {"webhook_id": webhook_id, "status": "failed", "response_status": status, "error": error}
