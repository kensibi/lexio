"""Dashboard route: API usage (how many SDK/API calls, how many succeeded and failed, and why).

Reads one organisation-scoped summary from ``private.usage_summary``. The organisation always comes
from the caller's token, never from a request parameter, and the read goes through the service client
(signed-in users have no direct access to ``private`` tables). Only requests whose credential was
verified are attributed to an organisation (see the migration), so a stranger cannot pad these numbers.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query

from app.auth.dependencies import ROLE_RANKS, _service_client, get_user_context
from app.models.auth import UserContext

logger = logging.getLogger(__name__)

router = APIRouter()

# range key -> (how far back, bucket size)
RANGES: dict[str, tuple[timedelta, str]] = {
    "24h": (timedelta(hours=24), "hour"),
    "7d": (timedelta(days=7), "day"),
    "30d": (timedelta(days=30), "day"),
}
SLUG_PATTERN = r"^[a-z0-9][a-z0-9\-_]{0,63}$"


@router.get("/usage")
async def get_usage(
    ctx: Annotated[UserContext, Depends(get_user_context)],
    range_: Annotated[Literal["24h", "7d", "30d"], Query(alias="range")] = "7d",
    api_key_id: Annotated[uuid.UUID | None, Query()] = None,
    prompt: Annotated[str | None, Query(pattern=SLUG_PATTERN)] = None,
    scope: Annotated[Literal["sdk", "all"], Query()] = "sdk",
):
    if ROLE_RANKS.get(ctx.role, 0) < ROLE_RANKS["member"]:
        raise HTTPException(status_code=403, detail="Insufficient role")

    span, bucket = RANGES[range_]
    to_ts = datetime.now(timezone.utc)
    from_ts = to_ts - span
    try:
        summary = (
            _service_client()
            .schema("private")
            .rpc("usage_summary", {
                "p_org_id": str(ctx.org_id),  # from the verified token, never from the query string
                "p_from": from_ts.isoformat(),
                "p_to": to_ts.isoformat(),
                "p_bucket": bucket,
                "p_api_key_id": str(api_key_id) if api_key_id else None,
                "p_prompt": prompt,
                "p_sdk_only": scope == "sdk",
            })
            .execute()
            .data
        )
        if not isinstance(summary, dict) or "totals" not in summary:
            raise ValueError("unexpected usage_summary result")
    except Exception:  # noqa: BLE001 - never leak database details to the browser
        logger.exception("usage_summary failed for org %s", ctx.org_id)
        raise HTTPException(status_code=500, detail="Could not load usage")

    return {
        **summary,
        "range": {"key": range_, "from": from_ts.isoformat(), "to": to_ts.isoformat(), "bucket": bucket},
    }
