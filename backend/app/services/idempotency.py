"""Idempotency-Key store for mutating routes (promote / rollback).

A retried request with the same key and the same body replays the stored
response instead of acting twice. The same key with a different body is a client
bug and is rejected (422). Entries live 24 h (``private.idempotency_keys``; an
hourly cron also purges them).

If the store cannot be read, ``lookup`` raises: not knowing whether a key was
already used, proceeding could apply the change twice. ``store`` never raises:
losing a stored response only costs a later replay its fast path (the
operation itself is already safe to repeat, see ``already_live``).
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any

from app.auth.dependencies import _service_client
from app.services.promotion import PromotionError

logger = logging.getLogger(__name__)

KEY_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")
TTL = timedelta(hours=24)


def valid_key(key: str) -> bool:
    return bool(KEY_RE.fullmatch(key))


def request_hash(route: str, body: dict[str, Any]) -> str:
    canonical = json.dumps({"route": route, "body": body}, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode()).hexdigest()


async def lookup(org_id: str, key: str, route: str, req_hash: str) -> dict[str, Any] | None:
    cutoff = (datetime.now(timezone.utc) - TTL).isoformat()
    rows = (
        _service_client()
        .schema("private")
        .from_("idempotency_keys")
        .select("request_hash, status_code, response")
        .eq("org_id", str(org_id))
        .eq("key", key)
        .eq("route", route)
        .gte("created_at", cutoff)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return None
    row = rows[0]
    if row["request_hash"] != req_hash:
        raise PromotionError(422, {"error": "idempotency_key_reused"})
    return {"status_code": row["status_code"], "response": row["response"]}


async def store(org_id: str, key: str, route: str, req_hash: str, status_code: int, response: dict[str, Any]) -> None:
    try:
        _service_client().schema("private").from_("idempotency_keys").upsert(
            {
                "org_id": str(org_id),
                "key": key,
                "route": route,
                "request_hash": req_hash,
                "status_code": status_code,
                "response": response,
            },
            on_conflict="org_id,key,route",
            ignore_duplicates=True,
        ).execute()
    except Exception as exc:  # noqa: BLE001 - see module docstring
        logger.warning("failed to store idempotency key: %r", exc)
