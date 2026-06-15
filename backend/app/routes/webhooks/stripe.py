"""HTTP route: POST /webhooks/stripe — port of supabase/functions/handle-stripe-webhook."""
from __future__ import annotations

import hashlib
import hmac
import time

import stripe
from fastapi import APIRouter, HTTPException, Request, Response
from supabase import create_client

from app.config import get_settings

router = APIRouter()


def _supabase():
    s = get_settings()
    return create_client(s.SUPABASE_URL, s.SUPABASE_SERVICE_ROLE_KEY)


def _verify_stripe_signature(payload: bytes, sig_header: str, secret: str) -> bool:
    """Verify Stripe webhook signature (HMAC-SHA256)."""
    try:
        parts = dict(p.split("=", 1) for p in sig_header.split(",") if "=" in p)
        timestamp = parts.get("t")
        signature = parts.get("v1")
        if not timestamp or not signature:
            return False
        signed_payload = f"{timestamp}.{payload.decode()}"
        expected = hmac.new(secret.encode(), signed_payload.encode(), hashlib.sha256).hexdigest()
        # Constant-time compare
        return hmac.compare_digest(expected, signature)
    except Exception:
        return False


@router.post("/webhooks/stripe")
async def handle_stripe_webhook(request: Request):
    settings = get_settings()
    body = await request.body()
    sig_header = request.headers.get("stripe-signature", "")

    if not _verify_stripe_signature(body, sig_header, settings.STRIPE_WEBHOOK_SECRET):
        raise HTTPException(status_code=400, detail="Invalid Stripe signature")

    try:
        event = stripe.Event.construct_from(
            __import__("json").loads(body), stripe.api_key
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    db = _supabase()
    private = db.schema("private")
    stripe.api_key = settings.STRIPE_SECRET_KEY

    if event["type"] in ("customer.subscription.updated", "customer.subscription.created"):
        sub = event["data"]["object"]
        customer_id = sub["customer"]

        org_res = (
            private.from_("organisations")
            .select("id")
            .eq("stripe_customer_id", customer_id)
            .single()
            .execute()
        )
        org = org_res.data
        if org:
            price_id = (sub.get("items", {}).get("data") or [{}])[0].get("price", {}).get("id", "")
            env_key = f"STRIPE_PRICE_{price_id.upper().replace('-', '_')}"
            import os
            plan = os.environ.get(env_key, "pro")
            sub_item_id = (sub.get("items", {}).get("data") or [{}])[0].get("id")

            private.from_("organisations").update(
                {
                    "plan": plan,
                    "stripe_subscription_id": sub["id"],
                    "stripe_subscription_item_id": sub_item_id,
                }
            ).eq("id", org["id"]).execute()

            # Enqueue cache bust via ARQ if redis available in request state
            try:
                arq_redis = request.app.state.arq_redis
                await arq_redis.enqueue_job("bust_rate_limit_cache", org_id=org["id"])
            except Exception:
                pass

    elif event["type"] == "customer.subscription.deleted":
        sub = event["data"]["object"]
        org_res = (
            private.from_("organisations")
            .select("id")
            .eq("stripe_customer_id", sub["customer"])
            .single()
            .execute()
        )
        org = org_res.data
        if org:
            private.from_("organisations").update(
                {
                    "plan": "free",
                    "stripe_subscription_id": None,
                    "stripe_subscription_item_id": None,
                }
            ).eq("id", org["id"]).execute()
            try:
                arq_redis = request.app.state.arq_redis
                await arq_redis.enqueue_job("bust_rate_limit_cache", org_id=org["id"])
            except Exception:
                pass

    elif event["type"] == "invoice.payment_failed":
        invoice = event["data"]["object"]
        org_res = (
            private.from_("organisations")
            .select("id")
            .eq("stripe_customer_id", invoice["customer"])
            .single()
            .execute()
        )
        org = org_res.data
        if org:
            private.from_("organisations").update({"payment_failed": True}).eq(
                "id", org["id"]
            ).execute()

    elif event["type"] == "invoice.paid":
        # Enqueue billing reconciliation
        try:
            arq_redis = request.app.state.arq_redis
            await arq_redis.enqueue_job("reconcile_billing")
        except Exception:
            pass

    return {"received": True}
