"""SDK route: invocation analytics."""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.auth.dependencies import _service_client, get_unrestricted_context
from app.models.auth import ApiKeyContext, UserContext

router = APIRouter()


@router.get("/analytics/invocations")
async def list_invocations(
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    slug: str | None = Query(default=None),
    from_ts: str | None = Query(default=None),
    to_ts: str | None = Query(default=None),
):
    db = _service_client()
    offset = (page - 1) * page_size

    query = (
        db.schema("private")
        .from_("sdk_invocations")
        .select("id, slug, label, latency_ms, status_code, created_at", count="exact")
        .eq("org_id", str(ctx.org_id))
        .order("created_at", desc=True)
        .range(offset, offset + page_size - 1)
    )
    if slug:
        query = query.eq("slug", slug)
    if from_ts:
        query = query.gte("created_at", from_ts)
    if to_ts:
        query = query.lte("created_at", to_ts)

    result = query.execute()
    return {
        "data": result.data or [],
        "total": result.count or 0,
        "page": page,
        "page_size": page_size,
    }
