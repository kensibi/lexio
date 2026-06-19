"""Dashboard routes: billing."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from app.auth.dependencies import _service_client, get_user_context
from app.models.auth import UserContext

router = APIRouter()

PLAN_DEFAULTS = {
    "free": {"concurrentComparisons": 2},
    "pro": {"concurrentComparisons": 10},
    "team": {"concurrentComparisons": 50},
    "enterprise": {"concurrentComparisons": 200},
}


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
    reset_at = now.replace(month=now.month % 12 + 1, day=1, hour=0, minute=0, second=0, microsecond=0)

    return {
        "org_id": ctx.org_id,
        "plan": plan,
        "byok_enabled": org.get("byok_enabled", False),
        "concurrent_comparisons_allowed": limits["concurrentComparisons"],
        "eval_included": True,
        "reset_at": reset_at.isoformat(),
    }
