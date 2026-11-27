import time
import json
from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse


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
            import hashlib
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
                return JSONResponse(
                    status_code=429,
                    content={"error": "Rate limit exceeded"},
                    headers={"Retry-After": "60"},
                )
        except Exception:
            # Fail-open: allow request if Redis unavailable
            pass

        return await call_next(request)
