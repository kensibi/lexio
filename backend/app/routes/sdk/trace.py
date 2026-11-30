"""SDK route: trace one operation by request id.

Returns what happened under a ``request_id`` for the caller's own org: the
request log rows (the HTTP request plus any queue jobs it started) and the
audit events it produced. Audit before/after payloads are never returned.
"""
from __future__ import annotations

import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException

from app.auth.dependencies import ROLE_RANKS, _service_client, get_unrestricted_context
from app.models.auth import ApiKeyContext, UserContext

router = APIRouter()

_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_READ_SCOPES = {"read", "write", "admin"}
_MAX_ROWS = 200

_REQUEST_COLUMNS = "request_id, method, route, status, latency_ms, error_code, key_prefix, actor_type, created_at"
_AUDIT_COLUMNS = "id, action, entity_type, entity_id, actor_type, actor_id, request_id, created_at"


def _require_read(ctx: UserContext | ApiKeyContext) -> None:
    if isinstance(ctx, ApiKeyContext):
        if not _READ_SCOPES.intersection(ctx.scopes):
            raise HTTPException(status_code=403, detail="API key missing read scope")
    elif ROLE_RANKS.get(ctx.role, 0) < ROLE_RANKS["member"]:
        raise HTTPException(status_code=403, detail="Insufficient role")


@router.get("/trace/{request_id}")
async def get_trace(
    request_id: str,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    _require_read(ctx)
    if not _REQUEST_ID_RE.fullmatch(request_id):
        raise HTTPException(status_code=404, detail="Trace not found")

    db = _service_client()
    org_id = str(ctx.org_id)
    requests = (
        db.schema("private").from_("api_request_log")
        .select(_REQUEST_COLUMNS)
        .eq("org_id", org_id).eq("request_id", request_id)
        .order("created_at").limit(_MAX_ROWS)
        .execute().data or []
    )
    audit_events = (
        db.schema("private").from_("audit_events")
        .select(_AUDIT_COLUMNS)
        .eq("org_id", org_id).eq("request_id", request_id)
        .order("created_at").limit(_MAX_ROWS)
        .execute().data or []
    )
    if not requests and not audit_events:
        raise HTTPException(status_code=404, detail="Trace not found")
    return {"request_id": request_id, "requests": requests, "audit_events": audit_events}
