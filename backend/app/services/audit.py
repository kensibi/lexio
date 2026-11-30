"""Audit event recording.

Writes structured audit rows into private.audit_events via the service-role
client. Failures are logged and swallowed — auditing must never break the
request path.

Sensitive material policy: decrypted prompt template text must never be
persisted in audit payloads. Any template-like field is stripped from
before/after payloads before insert.
"""
from __future__ import annotations

import logging
from typing import Any, Union

from app.models.auth import ApiKeyContext, UserContext
from app.tracing import current_request_id

logger = logging.getLogger(__name__)

# Fields that may contain decrypted prompt template text or other secrets.
SENSITIVE_FIELDS = {
    "template",
    "template_text",
    "user_prompt_template",
    "system_prompt",
    "p_template_text",
    "plaintext_key",
    "raw_key",
    "key_hash",
    "signing_secret",
}


def _sanitize(payload: dict[str, Any] | None) -> dict[str, Any] | None:
    if payload is None:
        return None
    return {k: v for k, v in payload.items() if k not in SENSITIVE_FIELDS}


def record_audit_event(
    ctx: Union[UserContext, ApiKeyContext],
    action: str,
    entity_type: str,
    entity_id: str | None,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
    request_id: str | None = None,
) -> None:
    """Record an audit event. Never raises.

    ``request_id`` defaults to the id of the request being traced, so every
    audit row can be joined to ``private.api_request_log``.
    """
    try:
        if request_id is None:
            request_id = current_request_id()
        from app.auth.dependencies import _service_client

        if isinstance(ctx, UserContext):
            actor_type, actor_id = "user", ctx.user_id
        elif isinstance(ctx, ApiKeyContext):
            actor_type, actor_id = "api_key", ctx.api_key_id
        else:  # pragma: no cover — defensive
            actor_type, actor_id = "system", None

        db = _service_client()
        (
            db.schema("private")
            .from_("audit_events")
            .insert({
                "org_id": str(ctx.org_id),
                "actor_type": actor_type,
                "actor_id": str(actor_id) if actor_id else None,
                "action": action,
                "entity_type": entity_type,
                "entity_id": str(entity_id) if entity_id else None,
                "before": _sanitize(before),
                "after": _sanitize(after),
                "request_id": request_id,
            })
            .execute()
        )
    except Exception:
        logger.exception("Failed to record audit event action=%s entity_type=%s", action, entity_type)
