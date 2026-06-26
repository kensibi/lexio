"""SDK route: quota status."""
from __future__ import annotations

from calendar import monthrange
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends

from app.auth.dependencies import _service_client, get_any_context
from app.models.auth import ApiKeyContext, UserContext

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
        .select("plan, monthly_token_limit, byok_enabled, concurrent_comparisons_allowed")
        .eq("id", org_id)
        .single()
        .execute()
    )
    org = org_result.data or {}

    now = datetime.now(timezone.utc)
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    # First day of next month
    last_day = monthrange(now.year, now.month)[1]
    next_month_start = now.replace(day=last_day, hour=0, minute=0, second=0, microsecond=0)
    if next_month_start.month == 12:
        reset_at = next_month_start.replace(year=next_month_start.year + 1, month=1, day=1)
    else:
        reset_at = next_month_start.replace(month=next_month_start.month + 1, day=1)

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

    return {
        "org_id": org_id,
        "plan": org.get("plan", "free"),
        "used_tokens": used_tokens,
        "limit_tokens": limit_tokens,
        "remaining_tokens": max(0, limit_tokens - used_tokens),
        "byok_enabled": org.get("byok_enabled", False),
        "concurrent_comparisons_allowed": org.get("concurrent_comparisons_allowed", 1),
        "reset_at": reset_at.isoformat(),
    }
