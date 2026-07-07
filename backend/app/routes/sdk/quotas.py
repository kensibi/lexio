"""SDK route: quota status."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends

from app.auth.dependencies import _service_client, get_any_context
from app.models.auth import ApiKeyContext, UserContext
from app.models.common import PLAN_DEFAULTS

router = APIRouter()


@router.get("/quotas")
async def get_quotas(
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_any_context)],
):
    org_id = ctx.org_id
    db = _service_client()

    org_result = (
        db.schema("private")
        .from_("organisations")
        .select("plan, monthly_token_limit, byok_enabled")
        .eq("id", org_id)
        .single()
        .execute()
    )
    org = org_result.data or {}

    now = datetime.now(timezone.utc)
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    reset_at = now.replace(month=now.month % 12 + 1, day=1, hour=0, minute=0, second=0, microsecond=0)
    if now.month == 12:
        reset_at = reset_at.replace(year=now.year + 1)

    usage_result = (
        db.schema("private")
        .from_("token_usage")
        .select("input_tokens, output_tokens")
        .eq("organisation_id", org_id)
        .gte("recorded_at", month_start.isoformat())
        .execute()
    )
    usage = usage_result.data or []
    used_tokens = sum((r.get("input_tokens") or 0) + (r.get("output_tokens") or 0) for r in usage)
    limit_tokens = org.get("monthly_token_limit") or 0

    plan = org.get("plan", "free")
    limits = PLAN_DEFAULTS.get(plan, PLAN_DEFAULTS["free"])

    return {
        "org_id": org_id,
        "plan": plan,
        "used_tokens": used_tokens,
        "limit_tokens": limit_tokens,
        "remaining_tokens": max(0, limit_tokens - used_tokens),
        "byok_enabled": org.get("byok_enabled", False),
        "concurrent_comparisons_allowed": limits["concurrentComparisons"],
        "reset_at": reset_at.isoformat(),
    }
