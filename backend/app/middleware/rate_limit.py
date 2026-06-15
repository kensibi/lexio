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
        org_id = request.headers.get("x-org-id")
        if not org_id:
            return await call_next(request)

        redis = getattr(request.app.state, "redis", None)
        if redis is None:
            return await call_next(request)

        try:
            environment = "development"
            # Try to get environment from app settings
            settings = getattr(request.app.state, "settings", None)
            if settings:
                environment = settings.ENVIRONMENT

            window_bucket = int(time.time() // 60)
            key = f"lx:{environment}:rl:{org_id}:{window_bucket}"

            count = await redis.incr(key)
            if count == 1:
                await redis.expire(key, 120)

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
