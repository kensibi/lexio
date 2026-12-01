import os
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.redis_client import get_redis_client
from app.db.worker import init_worker_pool, close_worker_pool
from app.middleware.logging import TracingMiddleware
from app.middleware.rate_limit import RateLimitMiddleware
from app.routes.health import router as health_router
from app.routes.sdk import router as sdk_router
from app.routes.dashboard import router as dashboard_router
from app.routes.internal import router as internal_router

@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    # Redis is optional (e.g. Vercel without a worker): routes/middleware handle None.
    app.state.redis = get_redis_client(settings)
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
    allow_headers=["Authorization", "Content-Type", "x-api-key", "x-org-id", "x-lexio-sdk-version", "x-request-id"],
    expose_headers=["X-Request-ID"],
)
app.add_middleware(RateLimitMiddleware)
# Added last = outermost, so it sees every response (429s and unhandled 500s included).
app.add_middleware(TracingMiddleware)

app.include_router(health_router)
app.include_router(sdk_router)
app.include_router(dashboard_router)
app.include_router(internal_router)


@app.exception_handler(RequestValidationError)
async def validation_handler(request, exc: RequestValidationError):
    # Drop `input`, `ctx` and `url`: pydantic echoes the request data, which may hold secrets (BYOK keys).
    detail = [
        {"type": e.get("type"), "loc": list(e.get("loc", ())), "msg": e.get("msg")}
        for e in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": detail})


@app.exception_handler(Exception)
async def generic_handler(request, exc):
    from fastapi.responses import JSONResponse
    return JSONResponse(status_code=500, content={"error": "Internal server error"})
