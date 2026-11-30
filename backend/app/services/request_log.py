"""Persist one row per request/job into private.api_request_log.

Never raises and never blocks the caller for long: the (synchronous) Supabase
call runs in a worker thread under a 2 s timeout, and every failure is logged
and swallowed.
"""
from __future__ import annotations

import logging

import anyio

from app.tracing import TraceState

logger = logging.getLogger(__name__)

INSERT_TIMEOUT_S = 2


async def record_request(state: TraceState) -> None:
    try:
        from app.auth.dependencies import _service_client

        row = {
            "request_id": state.request_id,
            "org_id": state.org_id,
            "api_key_id": state.api_key_id,
            "key_prefix": state.key_prefix,
            "actor_type": state.actor_type,
            "actor_id": state.actor_id,
            "method": state.method,
            "route": state.route,
            "status": state.status,
            "latency_ms": state.latency_ms,
            "error_code": state.error_code,
        }

        def _insert() -> None:
            _service_client().schema("private").from_("api_request_log").insert(row).execute()

        with anyio.fail_after(INSERT_TIMEOUT_S):
            await anyio.to_thread.run_sync(_insert)
    except BaseException as exc:  # noqa: BLE001 - recording must never break a request
        if isinstance(exc, (KeyboardInterrupt, SystemExit)):
            raise
        logger.warning("failed to record request %s: %r", state.request_id, exc)
