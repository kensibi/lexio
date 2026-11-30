"""Per-request trace state.

One mutable ``TraceState`` per request, held in a ContextVar. The tracing
middleware creates it; auth code fills in the actor; audit events and queue
envelopes read the request id. Because the state is a mutable object, updates
made inside the app (which Starlette may run in a different task) are visible
to the middleware that created it.
"""
from __future__ import annotations

import re
import uuid
from contextvars import ContextVar
from dataclasses import dataclass

_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


@dataclass
class TraceState:
    request_id: str
    method: str = ""
    route: str = ""
    # Route template resolved by code that answers before routing (the rate limiter's 429);
    # used only when the router never matched the request.
    route_hint: str | None = None
    status: int | None = None
    latency_ms: int | None = None
    org_id: str | None = None
    api_key_id: str | None = None
    key_prefix: str | None = None
    actor_type: str | None = None  # "user" | "api_key" | None
    actor_id: str | None = None
    error_code: str | None = None
    prompt_slug: str | None = None
    sdk_version: str | None = None


_current: ContextVar[TraceState | None] = ContextVar("lexio_trace", default=None)


def normalize_request_id(raw: str | None) -> str:
    """Return ``raw`` if it is a safe id, otherwise a fresh UUID4 string."""
    if raw is not None and _REQUEST_ID_RE.fullmatch(raw):
        return raw
    return str(uuid.uuid4())


def start_trace(request_id: str) -> TraceState:
    state = TraceState(request_id=request_id)
    _current.set(state)
    return state


def current_trace() -> TraceState | None:
    return _current.get()


def current_request_id() -> str | None:
    state = _current.get()
    return state.request_id if state else None


def set_actor(
    *,
    org_id: str | None,
    actor_type: str | None,
    actor_id: str | None,
    api_key_id: str | None = None,
    key_prefix: str | None = None,
) -> None:
    state = _current.get()
    if state is None:
        return
    state.org_id = str(org_id) if org_id else None
    state.actor_type = actor_type
    state.actor_id = str(actor_id) if actor_id else None
    state.api_key_id = str(api_key_id) if api_key_id else None
    if key_prefix is not None:
        state.key_prefix = key_prefix


def set_error_code(code: str) -> None:
    state = _current.get()
    if state is not None:
        state.error_code = code


# ----------------------------------------------------------------------------- usage fields
_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9\-_]{0,63}$")


def set_route_hint(template: str | None) -> None:
    state = current_trace()
    if state is not None and template:
        state.route_hint = template


def set_prompt(slug: str | None) -> None:
    """Record which prompt a request is about (only well-formed slugs: it is user input)."""
    state = _current.get()
    if state is not None and slug and _SLUG_RE.fullmatch(slug):
        state.prompt_slug = slug


def set_key_prefix(value: str | None) -> None:
    """Record the first 16 characters of a Lexio API key, for operators only.

    Never used to attribute a request to an organisation (a prefix is displayed in the dashboard, so
    anyone could send junk carrying someone else's). Values that are not Lexio keys (a third-party
    key pasted by mistake) are ignored, and an already recorded prefix is kept.
    """
    state = _current.get()
    if state is None or state.key_prefix is not None:
        return
    if value and value.startswith("lx_") and len(value) >= 16:
        state.key_prefix = value[:16]
