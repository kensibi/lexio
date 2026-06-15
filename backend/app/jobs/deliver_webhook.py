"""ARQ job: deliver_webhook — port of supabase/functions/deliver-webhook."""
from __future__ import annotations

import hashlib
import hmac
import json
from datetime import datetime, timezone

import httpx
from supabase import create_client

from app.config import get_settings


def _supabase():
    s = get_settings()
    return create_client(s.SUPABASE_URL, s.SUPABASE_SERVICE_ROLE_KEY)


def _hmac_sign(secret: str, payload: str) -> str:
    sig = hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()
    return f"sha256={sig}"


async def deliver_webhook(
    ctx: dict,
    webhook_id: str,
    event_type: str,
    payload: dict,
) -> dict:
    db = _supabase()

    # Fetch the webhook row (URL + signing secret)
    hook_res = (
        db.schema("private")
        .from_("webhooks")
        .select("id, url, signing_secret")
        .eq("id", webhook_id)
        .single()
        .execute()
    )
    hook = hook_res.data
    if not hook:
        return {"error": "webhook not found"}

    body_obj = {
        "event": event_type,
        **payload,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    body = json.dumps(body_obj, separators=(",", ":"))
    signature = _hmac_sign(hook["signing_secret"], body)

    response_code = 0
    error_message: str | None = None
    status = "failed"

    try:
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                hook["url"],
                content=body,
                headers={
                    "Content-Type": "application/json",
                    "X-Lexio-Signature": signature,
                    "X-Lexio-Event": event_type,
                },
            )
        response_code = resp.status_code
        status = "delivered" if resp.is_success else "failed"
    except Exception as exc:
        error_message = str(exc)

    db.schema("private").from_("webhook_deliveries").insert(
        {
            "webhook_id": webhook_id,
            "event_type": event_type,
            "payload": payload,
            "status": status,
            "response_code": response_code,
            "error_message": error_message,
        }
    ).execute()

    return {"webhook_id": webhook_id, "status": status, "response_code": response_code}


# ARQ job settings for retries
deliver_webhook.retry = 3  # type: ignore[attr-defined]
