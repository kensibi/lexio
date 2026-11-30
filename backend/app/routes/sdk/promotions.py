"""SDK routes: promote a prompt version to live, roll back, and read the history.

``{prompt_ref}`` is a prompt id or slug. Auth is a user (admin+) or an API key
with the ``promote`` scope (and, if restricted, the prompt on its allowlist).
Both mutating routes accept an ``Idempotency-Key`` header and an
``expected_current_version`` guard so CI pipelines can retry and race safely.
"""
from __future__ import annotations

from typing import Annotated, Any, Awaitable, Callable

from fastapi import APIRouter, Depends, Header, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.auth.dependencies import get_any_context
from app.models.auth import ApiKeyContext, UserContext
from app.services import idempotency, promotion
from app.services.promotion import PromotionError

router = APIRouter()

Ctx = Annotated[UserContext | ApiKeyContext, Depends(get_any_context)]
IdempotencyKey = Annotated[str | None, Header(alias="Idempotency-Key")]


class PromoteBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version_id: str | None = None
    version_number: int | None = Field(default=None, ge=1)
    expected_current_version: int | None = Field(default=None, ge=1)
    dry_run: bool = False


class RollbackBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    to_version: int | None = Field(default=None, ge=1)
    expected_current_version: int | None = Field(default=None, ge=1)
    dry_run: bool = False


async def _run(
    ctx: UserContext | ApiKeyContext,
    operation: str,
    prompt_ref: str,
    body: BaseModel,
    key: str | None,
    action: Callable[[], Awaitable[dict[str, Any]]],
) -> JSONResponse:
    try:
        promotion.check_access(ctx, prompt_ref)  # before the idempotency lookup, see check_access
        if key is None:
            return JSONResponse(await action())
        if not idempotency.valid_key(key):
            raise PromotionError(422, {"error": "invalid_idempotency_key"})
        route = f"{operation}:{prompt_ref}"
        # expected_current_version is a guard, not part of what the operation is: a CI re-run
        # recomputes it (it moved because of the first run) and must still replay, not conflict.
        req_hash = idempotency.request_hash(route, body.model_dump(exclude={"expected_current_version"}))
        hit = await idempotency.lookup(str(ctx.org_id), key, route, req_hash)
        if hit is not None:
            return JSONResponse(hit["response"], status_code=hit["status_code"], headers={"Idempotent-Replayed": "true"})
        result = await action()
        await idempotency.store(str(ctx.org_id), key, route, req_hash, 200, result)
        return JSONResponse(result)
    except PromotionError as exc:
        return JSONResponse(exc.payload, status_code=exc.status_code)


@router.post("/prompts/{prompt_ref}/promote")
async def promote_prompt_version(
    prompt_ref: str,
    body: PromoteBody,
    ctx: Ctx,
    idempotency_key: IdempotencyKey = None,
):
    return await _run(
        ctx, "promote", prompt_ref, body, idempotency_key,
        lambda: promotion.promote(
            ctx, prompt_ref,
            version_id=body.version_id,
            version_number=body.version_number,
            expected_current_version=body.expected_current_version,
            dry_run=body.dry_run,
        ),
    )


@router.post("/prompts/{prompt_ref}/rollback")
async def rollback_prompt(
    prompt_ref: str,
    body: RollbackBody,
    ctx: Ctx,
    idempotency_key: IdempotencyKey = None,
):
    return await _run(
        ctx, "rollback", prompt_ref, body, idempotency_key,
        lambda: promotion.rollback(
            ctx, prompt_ref,
            to_version=body.to_version,
            expected_current_version=body.expected_current_version,
            dry_run=body.dry_run,
        ),
    )


@router.get("/prompts/{prompt_ref}/promotions")
async def promotion_history(
    prompt_ref: str,
    ctx: Ctx,
    limit: int = Query(default=50, ge=1, le=200),
):
    try:
        return {"data": await promotion.history(ctx, prompt_ref, limit=limit)}
    except PromotionError as exc:
        return JSONResponse(exc.payload, status_code=exc.status_code)
