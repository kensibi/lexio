"""Dashboard routes: billing."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.config import get_settings
from app.auth.dependencies import _service_client, get_user_context, require_role
from app.models.auth import UserContext

router = APIRouter()

PLAN_DEFAULTS = {
    "free": {"concurrentComparisons": 2},
    "pro": {"concurrentComparisons": 10},
    "team": {"concurrentComparisons": 50},
    "enterprise": {"concurrentComparisons": 200},
}


class BillingPortalBody(BaseModel):
    return_url: str | None = None


@router.get("/billing/entitlement")
async def get_entitlement(
    ctx: Annotated[UserContext, Depends(get_user_context)],
):
    db = _service_client()
    result = (
        db.schema("private")
        .from_("organisations")
        .select("plan, byok_enabled")
        .eq("id", ctx.org_id)
        .single()
        .execute()
    )
    org = result.data
    if not org:
        raise HTTPException(status_code=404, detail="Organisation not found")

    plan = org.get("plan") or "free"
    limits = PLAN_DEFAULTS.get(plan, PLAN_DEFAULTS["free"])

    now = datetime.now(timezone.utc)
    if now.month == 12:
        reset_at = now.replace(year=now.year + 1, month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
    else:
        reset_at = now.replace(month=now.month + 1, day=1, hour=0, minute=0, second=0, microsecond=0)

    return {
        "org_id": ctx.org_id,
        "plan": plan,
        "byok_enabled": org.get("byok_enabled", False),
        "concurrent_comparisons_allowed": limits["concurrentComparisons"],
        "eval_included": True,
        "reset_at": reset_at.isoformat(),
    }


@router.post("/billing/portal")
async def create_billing_portal(
    body: BillingPortalBody,
    ctx: Annotated[UserContext, Depends(require_role("owner"))],
):
    import httpx

    s = get_settings()
    db = _service_client()

    org_result = (
        db.schema("private")
        .from_("organisations")
        .select("id, name, stripe_customer_id")
        .eq("id", ctx.org_id)
        .single()
        .execute()
    )
    org = org_result.data
    if not org:
        raise HTTPException(status_code=404, detail="Organisation not found")

    customer_id = org.get("stripe_customer_id")
    if not customer_id:
        user_result = (
            db.schema("private")
            .from_("users")
            .select("email")
            .eq("supabase_auth_id", ctx.user_id)
            .single()
            .execute()
        )
        user = user_result.data or {}
        async with httpx.AsyncClient() as client:
            resp = await client.post(
                "https://api.stripe.com/v1/customers",
                auth=(s.STRIPE_SECRET_KEY, ""),
                data={"name": org["name"], "email": user.get("email", ""), "metadata[organisation_id]": org["id"]},
            )
        if not resp.is_success:
            raise HTTPException(status_code=500, detail=f"Stripe error: {resp.text}")
        customer_id = resp.json()["id"]
        (
            db.schema("private")
            .from_("organisations")
            .update({"stripe_customer_id": customer_id})
            .eq("id", org["id"])
            .execute()
        )

    return_url = body.return_url or "https://app.lexio.studio/settings/billing"
    async with httpx.AsyncClient() as client:
        resp = await client.post(
            "https://api.stripe.com/v1/billing_portal/sessions",
            auth=(s.STRIPE_SECRET_KEY, ""),
            data={"customer": customer_id, "return_url": return_url},
        )
    if not resp.is_success:
        raise HTTPException(status_code=500, detail=f"Stripe error: {resp.text}")
    return {"url": resp.json()["url"]}
