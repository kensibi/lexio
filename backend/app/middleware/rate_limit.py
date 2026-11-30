import asyncio
import hashlib
import logging
import re
import time

from fastapi import Request
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse

from app.auth.api_key import resolve_api_key
from app.config import get_settings
from app.db.client import get_service_client
from app.tracing import set_actor, set_route_hint

logger = logging.getLogger(__name__)

ATTRIBUTION_TTL_S = 120
LOCK_TTL_S = 10            # a crashed verifier never blocks attribution for longer than this
LOCK_WAIT_STEP_S = 0.05    # rejected requests that lose the race wait up to ~2 s for the result;
LOCK_WAIT_STEPS = 40       # a lookup slower than that leaves that burst's rows unattributed (an undercount)


def _environment(app) -> str:
    settings = getattr(app.state, "settings", None)
    return settings.ENVIRONMENT if settings else "development"


def _revoked_marker(environment: str, api_key_id: str) -> str:
    return f"lx:{environment}:keyrevoked:{api_key_id}"


async def mark_key_revoked(app, api_key_id: str) -> None:
    """Called when a key is revoked: stop attributing 429s to it from the cache straight away.

    The attribution cache is keyed by the credential's hash, which a revoke does not have, so a marker
    keyed by key id (outliving the cache entry) is checked on every cached read. Never raises.
    """
    try:
        redis = getattr(app.state, "redis", None)
        if redis is not None:
            await redis.set(_revoked_marker(_environment(app), str(api_key_id)), "1", ex=ATTRIBUTION_TTL_S + 60)
    except Exception as exc:  # noqa: BLE001 - revocation itself must never fail because of this
        logger.debug("could not mark key revoked: %r", exc)


def _resolve_route(request: Request) -> None:
    """Record which route a rejected request was aimed at.

    A 429 returns before routing, so ``scope["route"]`` is empty and the request log would say
    ``unmatched`` (and the usage page's ``/sdk/`` filter would drop it). Match the path against the app's
    routes here, only on the rejection path. Never raises; no match leaves the route unmatched.
    """
    try:
        for pattern, template in _route_patterns(request.app):
            if pattern.fullmatch(request.url.path):
                set_route_hint(template)
                return
    except Exception:  # noqa: BLE001 - labelling must never change the 429
        pass


def _route_patterns(app) -> list[tuple[re.Pattern, str]]:
    """Path templates of every documented route, most specific first, compiled once per app.

    Built from the OpenAPI schema (public API, already holds each route's full template including
    include_router prefixes) rather than FastAPI's router internals.
    """
    cached = getattr(app.state, "_route_patterns", None)
    if cached is None:
        cached = []
        for template in app.openapi().get("paths", {}):
            parts = re.split(r"\{[^/}]+\}", template)
            regex = "[^/]+".join(re.escape(p) for p in parts)
            cached.append((re.compile(regex), template))
        cached.sort(key=lambda item: (item[1].count("{"), -len(item[1])))
        app.state._route_patterns = cached
    return cached
NOT_VERIFIABLE = "-"


class RateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, limit: int = 60):
        super().__init__(app)
        self.limit = limit

    async def dispatch(self, request: Request, call_next):
        auth_header = request.headers.get("authorization", "") or request.headers.get("x-api-key", "")
        if not auth_header:
            return await call_next(request)

        redis = getattr(request.app.state, "redis", None)
        if redis is None:
            return await call_next(request)

        try:
            rate_key = hashlib.sha256(auth_header.encode()).hexdigest()[:32]

            environment = "development"
            settings = getattr(request.app.state, "settings", None)
            if settings:
                environment = settings.ENVIRONMENT

            window_bucket = int(time.time() // 60)
            key = f"lx:{environment}:rl:{rate_key}:{window_bucket}"

            # MULTI/EXEC: INCR + EXPIRE applied atomically in one round trip, so a
            # dropped connection can never leave a counter without a TTL.
            async with redis.pipeline(transaction=True) as pipe:
                pipe.incr(key)
                pipe.expire(key, 120)
                count, _ = await pipe.execute()

            if count > self.limit:
                _resolve_route(request)
                await self._attribute_if_verified(request, redis, environment, rate_key, count)
                return JSONResponse(
                    status_code=429,
                    content={"error": "Rate limit exceeded"},
                    headers={"Retry-After": "60"},
                )
        except Exception:
            # Fail-open: allow request if Redis unavailable
            pass

        return await call_next(request)

    async def _attribute_if_verified(self, request: Request, redis, environment: str, rate_key: str, count: int) -> None:
        """Tie a rate-limited call to an organisation, but only if its credential is really valid.

        A rejected call is otherwise unattributed (the limiter runs before authentication). Attributing
        by anything the caller merely *claims*, such as a key prefix that the dashboard displays, would
        let a stranger pad another organisation's failure numbers. So the key is verified (its hash is
        checked) by one request at a time (a short Redis lock; concurrent rejected requests wait briefly for
        its result), and the outcome, including "could not be verified", is cached for 120 s: junk
        credentials cost one lookup per cache period at most, and other rejected calls cost none. Only API keys sent alone in x-api-key qualify. Never raises.
        """
        try:
            raw_key = request.headers.get("x-api-key")
            if not raw_key or request.headers.get("authorization"):
                return
            cache_key = f"lx:{environment}:keyorg:{rate_key}"
            outcome = await redis.get(cache_key)
            if outcome is None:
                # Exactly one request per credential verifies (a short lock); concurrent rejected
                # requests wait briefly for its result instead of being logged unattributed.
                if await redis.set(f"{cache_key}:lock", "1", nx=True, ex=LOCK_TTL_S):
                    outcome = NOT_VERIFIABLE
                    try:
                        settings = getattr(request.app.state, "settings", None) or get_settings()
                        ctx = await resolve_api_key(raw_key, get_service_client(settings))
                        outcome = f"{ctx.org_id}|{ctx.api_key_id}"
                    except Exception:
                        pass
                    await redis.set(cache_key, outcome, ex=ATTRIBUTION_TTL_S)
                    await redis.delete(f"{cache_key}:lock")
                else:
                    for _ in range(LOCK_WAIT_STEPS):
                        await asyncio.sleep(LOCK_WAIT_STEP_S)
                        outcome = await redis.get(cache_key)
                        if outcome is not None:
                            break
            if outcome and outcome != NOT_VERIFIABLE and "|" in outcome:
                org_id, key_id = outcome.split("|", 1)
                if await redis.exists(_revoked_marker(environment, key_id)):
                    return  # revoked since it was verified: no longer attributable
                set_actor(org_id=org_id, actor_type="api_key", actor_id=key_id, api_key_id=key_id)
        except Exception as exc:  # noqa: BLE001 - attribution must never affect the 429
            logger.debug("rate-limit attribution skipped: %r", exc)
