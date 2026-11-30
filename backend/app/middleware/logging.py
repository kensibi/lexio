"""Request tracing: one ``request_id`` per request, a JSON log line, and a
persisted ``private.api_request_log`` row.

Pure ASGI (not ``BaseHTTPMiddleware``) so it can wrap *every* response,
including 429s from the rate limiter and the 500 produced for unhandled
exceptions. Register it last so it is the outermost user middleware.
"""
from __future__ import annotations

import json
import logging
import re
import sys
import time

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.services import request_log
from app.tracing import normalize_request_id, start_trace

logger = logging.getLogger(__name__)

UNMATCHED = "unmatched"
_SDK_VERSION_RE = re.compile(r"^[A-Za-z0-9._-]{1,32}$")


def _route_template(scope: Scope) -> str:
    """Full route template, e.g. ``/sdk/prompts/{prompt_id}``, never the raw path.

    FastAPI reports only the route's path *relative to its router* in
    ``scope["route"]``, so ``/sdk/prompts`` and ``/dashboard/prompts`` would both
    read ``/prompts``. Recover the prefix from the request path: it is whatever
    precedes the route's own path rendered with the actual path params.
    """
    route = scope.get("route")
    template = getattr(route, "path", None)
    if not template:
        return UNMATCHED
    try:
        tail = getattr(route, "path_format", template).format(**scope.get("path_params", {}))
        path = scope.get("path", "")
        if tail and path.endswith(tail):
            return path[: len(path) - len(tail)] + template
    except Exception:  # noqa: BLE001 - labelling must never fail a request
        pass
    return template


class TracingMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        raw_id = None
        raw_sdk_version = None
        for name, value in scope.get("headers", []):
            if name == b"x-request-id":
                raw_id = value.decode("latin-1")
            elif name == b"x-lexio-sdk-version":
                raw_sdk_version = value.decode("latin-1")
        state = start_trace(normalize_request_id(raw_id))
        state.method = scope.get("method", "")
        if raw_sdk_version is not None and _SDK_VERSION_RE.fullmatch(raw_sdk_version):
            state.sdk_version = raw_sdk_version
        started = time.monotonic()
        response_started = False

        async def send_wrapper(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
                state.status = message["status"]
                headers = list(message.get("headers", []))
                headers.append((b"x-request-id", state.request_id.encode("latin-1")))
                message = {**message, "headers": headers}
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception:
            logger.exception("unhandled exception request_id=%s", state.request_id)
            if response_started:
                self._finish(scope, state, started)
                await self._record(scope, state)
                raise
            state.status = 500
            if state.error_code is None:
                state.error_code = "unhandled_exception"
            response = JSONResponse({"error": "Internal server error"}, status_code=500)
            await response(scope, receive, send_wrapper)

        if state.status is None:
            state.status = 500
        self._finish(scope, state, started)
        await self._record(scope, state)

    @staticmethod
    def _finish(scope: Scope, state, started: float) -> None:
        state.latency_ms = int((time.monotonic() - started) * 1000)
        state.route = _route_template(scope)
        if state.route == UNMATCHED and state.route_hint:
            state.route = state.route_hint
        log = {
            "request_id": state.request_id,
            "method": state.method,
            "route": state.route,
            "status": state.status,
            "duration_ms": state.latency_ms,
            "org_id": state.org_id,
            "actor_type": state.actor_type,
            "actor_id": state.actor_id,
            "key_prefix": state.key_prefix,
            "error_code": state.error_code,
        }
        print(json.dumps(log), file=sys.stdout, flush=True)

    @staticmethod
    async def _record(scope: Scope, state) -> None:
        if state.method == "GET" and scope.get("path") == "/health":
            return
        try:
            await request_log.record_request(state)
        except Exception:
            logger.exception("request log failed request_id=%s", state.request_id)
