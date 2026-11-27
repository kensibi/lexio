import os
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import redis.asyncio as aioredis

from app.config import get_settings, redis_enabled
from app.db.worker import init_worker_pool, close_worker_pool
from app.middleware.logging import RequestLoggingMiddleware
from app.middleware.rate_limit import RateLimitMiddleware
from app.routes.health import router as health_router
from app.routes.sdk import router as sdk_router
from app.routes.dashboard import router as dashboard_router
from app.routes.public_api import router as public_router
from app.routes.internal import router as internal_router

@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    # Redis is optional (e.g. Vercel without a worker): routes/middleware handle None.
    app.state.redis = (
        aioredis.from_url(settings.REDIS_URL, decode_responses=True)
        if redis_enabled(settings.REDIS_URL)
        else None
    )
    app.state.settings = settings
    # Nothing in the API path uses the pool; avoid idle DB connections per serverless instance.
    if settings.DATABASE_URL and not os.environ.get("VERCEL"):
        await init_worker_pool(settings.DATABASE_URL)
    yield
    if app.state.redis is not None:
        await app.state.redis.aclose()
    await close_worker_pool()


app = FastAPI(title="Lexio Backend", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://lexio.studio",
        "https://www.lexio.studio",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "x-api-key", "x-org-id", "x-lexio-sdk-version"],
)
app.add_middleware(RequestLoggingMiddleware)
app.add_middleware(RateLimitMiddleware)

app.include_router(health_router)
app.include_router(sdk_router)
app.include_router(dashboard_router)
app.include_router(public_router)
app.include_router(internal_router)


@app.exception_handler(Exception)
async def generic_handler(request, exc):
    from fastapi.responses import JSONResponse
    return JSONResponse(status_code=500, content={"error": "Internal server error"})
