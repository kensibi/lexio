"""Promote and roll back prompt versions.

One service used by the SDK routes, the dashboard route and (later) MCP, so all
of them share the same authorization, error mapping, audit and webhooks.

Authorization:
  * API key: needs the ``promote`` scope (``admin``/``write`` do not imply it); if
    the key has an allowlist (``prompt_ids``) the prompt must be on it.
  * User (JWT): role admin or above.
A prompt that does not exist in the caller's org, or is outside the key's
allowlist, is a 404, so another org's prompts cannot be probed.

The change itself is one SQL function per operation (see the
20261130110000_promotions migration): row lock, ``expected_current_version``
check, no-op when already live, and an immutable ``promotion_events`` row.
"""
from __future__ import annotations

import logging
import re
import uuid
from typing import Any, Union

from app.auth.dependencies import ROLE_RANKS, _service_client
from app.models.auth import ApiKeyContext, UserContext
from app.queue import enqueue
from app.services.audit import record_audit_event
from app.tracing import current_request_id, set_prompt

logger = logging.getLogger(__name__)

Ctx = Union[UserContext, ApiKeyContext]

WEBHOOK_EVENT = "prompt.stable.updated"
HISTORY_COLUMNS = (
    "id, kind, from_version_number, to_version_number, actor_type, actor_id, api_key_id, request_id, created_at"
)
MAX_HISTORY = 200


class PromotionError(Exception):
    """A request-level failure the route turns into ``JSONResponse(status_code, payload)``."""

    def __init__(self, status_code: int, payload: dict[str, Any]):
        super().__init__(f"{status_code} {payload}")
        self.status_code = status_code
        self.payload = payload


# --------------------------------------------------------------------- lookups
def _is_uuid(value: str) -> bool:
    try:
        uuid.UUID(value)
        return True
    except (ValueError, AttributeError, TypeError):
        return False


def resolve_prompt(db, org_id: str, ref: str) -> dict[str, Any]:
    """Find a live prompt of ``org_id`` by id or slug (``ref``)."""
    column = "id" if _is_uuid(ref) else "slug"
    rows = (
        db.schema("private")
        .from_("prompts")
        .select("id, slug")
        .eq("organisation_id", str(org_id))
        .is_("deleted_at", "null")
        .eq(column, ref)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise PromotionError(404, {"error": "prompt_not_found"})
    # Recorded only now, after the prompt is confirmed to be in the caller's org, so usage can be
    # broken down per prompt and another org's slugs never reach this org's numbers.
    set_prompt(rows[0].get("slug"))
    return rows[0]


def _resolve_version_id(db, prompt_id: str, version_id: str | None, version_number: int | None) -> str:
    query = db.schema("private").from_("prompt_versions").select("id").eq("prompt_id", prompt_id)
    if version_id is not None:
        if not _is_uuid(version_id):
            raise PromotionError(404, {"error": "version_not_found"})
        query = query.eq("id", version_id)
    else:
        query = query.eq("version_number", version_number)
    rows = query.limit(1).execute().data or []
    if not rows:
        raise PromotionError(404, {"error": "version_not_found"})
    return str(rows[0]["id"])


# ---------------------------------------------------------------- authorization
def authorize(ctx: Ctx, prompt: dict[str, Any]) -> None:
    """Who may promote or roll back ``prompt`` (already resolved inside the caller's org)."""
    if isinstance(ctx, ApiKeyContext):
        if "promote" not in ctx.scopes:
            raise PromotionError(403, {"error": "missing_promote_scope"})
        _check_allowlist(ctx, prompt)
    elif ROLE_RANKS.get(ctx.role, 0) < ROLE_RANKS["admin"]:
        raise PromotionError(403, {"error": "insufficient_role"})


def _check_allowlist(ctx: ApiKeyContext, prompt: dict[str, Any]) -> None:
    if ctx.prompt_ids is not None and str(prompt["id"]) not in {str(p) for p in ctx.prompt_ids}:
        raise PromotionError(404, {"error": "prompt_not_found"})


def _authorize_read(ctx: Ctx, prompt: dict[str, Any]) -> None:
    if isinstance(ctx, ApiKeyContext):
        if not {"read", "write", "admin", "promote"} & set(ctx.scopes):
            raise PromotionError(403, {"error": "missing_read_scope"})
        _check_allowlist(ctx, prompt)
    elif ROLE_RANKS.get(ctx.role, 0) < ROLE_RANKS["member"]:
        raise PromotionError(403, {"error": "insufficient_role"})


def check_access(ctx: Ctx, prompt_ref: str) -> dict[str, Any]:
    """Resolve ``prompt_ref`` inside the caller's org and authorize promotion on it.

    Routes call this before consulting the idempotency store, so a stored response
    is never replayed to a caller who is not allowed to act on the prompt.
    """
    prompt = resolve_prompt(_service_client(), str(ctx.org_id), prompt_ref)
    authorize(ctx, prompt)
    return prompt


def _actor(ctx: Ctx) -> tuple[str, str, str | None]:
    if isinstance(ctx, ApiKeyContext):
        return "api_key", str(ctx.api_key_id), str(ctx.api_key_id)
    return "user", str(ctx.user_id), None


# -------------------------------------------------------------------- rpc calls
_RPC_ERRORS = {
    "LX404": 404,  # prompt_not_found
    "LX405": 404,  # version_not_found
    "LX409": 409,  # stale_expected_version
    "LX410": 409,  # no_rollback_target
}


def _call(db, function: str, params: dict[str, Any]) -> dict[str, Any]:
    try:
        return db.schema("private").rpc(function, params).execute().data
    except Exception as exc:  # postgrest APIError carries .code/.message/.details
        status = _RPC_ERRORS.get(getattr(exc, "code", None))
        if status is None:
            raise
        message = getattr(exc, "message", None) or str(exc)
        payload: dict[str, Any] = {"error": message}
        if exc.code == "LX409":
            details = getattr(exc, "details", None)
            payload["current_version"] = int(details) if details not in (None, "") and str(details).isdigit() else None
        raise PromotionError(status, payload) from exc


def _present(result: dict[str, Any], prompt: dict[str, Any]) -> dict[str, Any]:
    return {**result, "slug": prompt["slug"], "request_id": current_request_id()}


async def _after(ctx: Ctx, prompt: dict[str, Any], result: dict[str, Any]) -> None:
    """Audit and announce a change that really happened (not no-ops or dry runs)."""
    if not result.get("changed"):
        return
    frm, to = result.get("from"), result["to"]
    record_audit_event(
        ctx,
        f"prompt_version.{result['action']}",
        "prompt_version",
        to["id"],
        before={"prompt_id": prompt["id"], "version_number": frm["version_number"] if frm else None},
        after={"prompt_id": prompt["id"], "version_number": to["version_number"], "event_id": result.get("event_id")},
    )
    await notify_webhooks(str(ctx.org_id), prompt, result, ctx)


# ------------------------------------------------------------------- operations
async def promote(
    ctx: Ctx,
    prompt_ref: str,
    *,
    version_id: str | None = None,
    version_number: int | None = None,
    expected_current_version: int | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    if (version_id is None) == (version_number is None):
        raise PromotionError(422, {"error": "exactly_one_of_version_id_or_version_number"})
    db = _service_client()
    prompt = resolve_prompt(db, str(ctx.org_id), prompt_ref)
    authorize(ctx, prompt)
    target = _resolve_version_id(db, str(prompt["id"]), version_id, version_number)
    actor_type, actor_id, api_key_id = _actor(ctx)
    result = _call(db, "promote_version_for_org", {
        "p_org_id": str(ctx.org_id),
        "p_prompt_id": str(prompt["id"]),
        "p_version_id": target,
        "p_actor_type": actor_type,
        "p_actor_id": actor_id,
        "p_api_key_id": api_key_id,
        "p_request_id": current_request_id(),
        "p_expected_current_version": expected_current_version,
        "p_dry_run": dry_run,
    })
    await _after(ctx, prompt, result)
    return _present(result, prompt)


async def rollback(
    ctx: Ctx,
    prompt_ref: str,
    *,
    to_version: int | None = None,
    expected_current_version: int | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    db = _service_client()
    prompt = resolve_prompt(db, str(ctx.org_id), prompt_ref)
    authorize(ctx, prompt)
    actor_type, actor_id, api_key_id = _actor(ctx)
    result = _call(db, "rollback_prompt_for_org", {
        "p_org_id": str(ctx.org_id),
        "p_prompt_id": str(prompt["id"]),
        "p_to_version_number": to_version,
        "p_actor_type": actor_type,
        "p_actor_id": actor_id,
        "p_api_key_id": api_key_id,
        "p_request_id": current_request_id(),
        "p_expected_current_version": expected_current_version,
        "p_dry_run": dry_run,
    })
    await _after(ctx, prompt, result)
    return _present(result, prompt)


async def history(ctx: Ctx, prompt_ref: str, *, limit: int = 50) -> list[dict[str, Any]]:
    db = _service_client()
    prompt = resolve_prompt(db, str(ctx.org_id), prompt_ref)
    _authorize_read(ctx, prompt)
    limit = max(1, min(int(limit), MAX_HISTORY))
    return (
        db.schema("private")
        .from_("promotion_events")
        .select(HISTORY_COLUMNS)
        .eq("org_id", str(ctx.org_id))
        .eq("prompt_id", str(prompt["id"]))
        .order("seq", desc=True)
        .limit(limit)
        .execute()
        .data
        or []
    )


# --------------------------------------------------------------------- webhooks
async def notify_webhooks(org_id: str, prompt: dict[str, Any], result: dict[str, Any], ctx: Ctx) -> None:
    """Queue a delivery to each active, subscribed webhook of the org. Best effort: never raises."""
    try:
        hooks = (
            _service_client()
            .schema("private")
            .from_("webhooks")
            .select("id, events")
            .eq("organisation_id", str(org_id))
            .eq("is_active", True)
            .execute()
            .data
            or []
        )
        frm, to = result.get("from"), result["to"]
        payload = {
            "prompt_id": str(prompt["id"]),
            "slug": prompt.get("slug"),
            "action": result["action"],
            "from_version": frm["version_number"] if frm else None,
            "to_version": to["version_number"],
            "actor_type": _actor(ctx)[0],
            "request_id": current_request_id(),
        }
        for hook in hooks:
            if WEBHOOK_EVENT not in (hook.get("events") or []):
                continue
            try:
                await enqueue("deliver_webhook", webhook_id=hook["id"], event_type=WEBHOOK_EVENT, payload=payload)
            except Exception as exc:  # noqa: BLE001 - one subscriber's failure must not skip the others
                logger.warning("could not queue webhook %s: %r", hook.get("id"), exc)
    except Exception as exc:  # noqa: BLE001 - announcing must never fail a promotion
        logger.warning("webhook notification failed: %r", exc)
