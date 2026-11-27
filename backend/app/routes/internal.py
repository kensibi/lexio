"""Internal job endpoints (cron + manual). Authenticated by a shared secret; fail closed."""
from __future__ import annotations

import hmac
import logging
import os
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from app.jobs.dispatch import CRON_JOBS, JOBS, InvalidPayload, UnknownJob, run_job

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/internal", tags=["internal"], include_in_schema=False)


def _authorize(request: Request) -> None:
    secrets = [s for s in (os.environ.get("INTERNAL_JOB_SECRET"), os.environ.get("CRON_SECRET")) if s]
    if not secrets:
        raise HTTPException(status_code=503, detail="internal jobs not configured")
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail="missing bearer token")
    ok = False
    for secret in secrets:  # no short-circuit: compare against every secret
        ok |= hmac.compare_digest(token.encode(), secret.encode())
    if not ok:
        raise HTTPException(status_code=403, detail="forbidden")


async def _run(name: str, payload: dict[str, Any]) -> dict[str, Any]:
    try:
        result = await run_job(name, payload)
    except UnknownJob:
        raise HTTPException(status_code=404, detail="unknown job")
    except InvalidPayload as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except Exception:
        logger.exception("internal job %s failed", name)
        raise HTTPException(status_code=500, detail="job failed")  # transient: caller may retry
    return {"job": name, "result": result}


@router.post("/jobs/{name}")
async def run_internal_job(name: str, request: Request):
    _authorize(request)
    if name not in JOBS:
        raise HTTPException(status_code=404, detail="unknown job")
    try:
        payload = await request.json() if await request.body() else {}
    except ValueError:
        raise HTTPException(status_code=422, detail="invalid JSON")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=422, detail="payload must be an object")
    return await _run(name, payload)


@router.get("/cron/{name}")
async def run_cron_job(name: str, request: Request):
    """Target of vercel.json crons (Vercel sends GET + Authorization: Bearer $CRON_SECRET)."""
    _authorize(request)
    if name not in CRON_JOBS:
        raise HTTPException(status_code=404, detail="unknown cron job")
    return await _run(name, {})
