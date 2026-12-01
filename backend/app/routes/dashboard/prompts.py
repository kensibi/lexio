"""Dashboard routes: prompt CRUD."""
from __future__ import annotations

import logging
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from postgrest.exceptions import APIError
from pydantic import BaseModel, Field

from app.auth.dependencies import _service_client, _user_client, get_user_context, require_role
from app.models.auth import UserContext
from app.services import promotion
from app.services.audit import record_audit_event
from app.services.promotion import PromotionError

router = APIRouter()
logger = logging.getLogger(__name__)


class CreateVersionBody(BaseModel):
    user_prompt_template: str
    system_prompt: str | None = None
    label: str | None = None
    variable_definitions: list[dict[str, Any]] = []


class CreatePromptBody(BaseModel):
    slug: str = Field(pattern=r'^[a-z0-9][a-z0-9-]{0,63}$')
    name: str
    description: str | None = None
    tags: list[str] = []
    initial_version: CreateVersionBody | None = None


class UpdatePromptBody(BaseModel):
    name: str | None = None
    description: str | None = None
    tags: list[str] | None = None


@router.get("/prompts")
async def list_prompts(
    ctx: Annotated[UserContext, Depends(get_user_context)],
):
    db = _service_client()
    result = (
        db.schema("private")
        .from_("prompts")
        .select("id, slug, name, description, tags, created_at, deleted_at")
        .eq("organisation_id", ctx.org_id)
        .is_("deleted_at", "null")
        .order("created_at", desc=True)
        .execute()
    )
    return {"data": result.data or [], "total": len(result.data or [])}


def _discard_new_prompt(ctx: UserContext, prompt_id: Any) -> bool:
    """Hard-delete a prompt created moments ago (versions first: prompt_versions.prompt_id has
    no ON DELETE CASCADE) so the slug is free for a retry. Never raises; returns whether it worked."""
    try:
        svc = _service_client()
        svc.schema("private").from_("prompt_versions").delete().eq("prompt_id", prompt_id).execute()
        (
            svc.schema("private")
            .from_("prompts")
            .delete()
            .eq("id", prompt_id)
            .eq("organisation_id", ctx.org_id)
            .execute()
        )
        return True
    except Exception:
        logger.exception("Could not remove prompt %s after a failed create", prompt_id)
        return False


@router.post("/prompts", status_code=201)
async def create_prompt(
    body: CreatePromptBody,
    ctx: Annotated[UserContext, Depends(get_user_context)],
):
    db = _user_client(ctx.jwt_token)
    try:
        result = db.schema("api").rpc("create_prompt", {
            "p_slug": body.slug,
            "p_name": body.name,
            "p_description": body.description,
        }).execute()
    except APIError as exc:
        if exc.code == "23505":
            raise HTTPException(status_code=409, detail="A prompt with this slug already exists") from exc
        raise
    prompt_id = result.data

    version_id: str | None = None
    version_number = 1
    if body.tags or body.initial_version:
        step = "tags_failed"
        tags_applied = False
        try:
            if body.tags:
                db.schema("api").rpc("update_prompt", {"p_id": prompt_id, "p_tags": body.tags}).execute()
                tags_applied = True
            if body.initial_version:
                step = "version_failed"
                version_id, version_number = _create_version(ctx, prompt_id, body.initial_version)
                if not version_id:
                    raise RuntimeError("version RPC returned no id")
        except Exception as exc:
            logger.exception("Creating prompt %s failed after the prompt row was written", prompt_id)
            deleted = _discard_new_prompt(ctx, prompt_id)
            # api.create_prompt (and update_prompt) already wrote immutable audit_log rows;
            # record the compensation so the history is truthful. Never include template text.
            record_audit_event(ctx, "prompt.create_rolled_back", "prompt", prompt_id,
                               after={"slug": body.slug, "reason": step,
                                      "prompt_deleted": deleted, "tags_applied": tags_applied})
            if isinstance(exc, HTTPException):
                raise
            raise HTTPException(
                status_code=502,
                detail=("Could not create the prompt; nothing was saved" if deleted
                        else "Could not create the prompt; a partial prompt may remain — contact support"),
            ) from exc

    record_audit_event(ctx, "prompt.create", "prompt", prompt_id,
                       after={"slug": body.slug, "name": body.name,
                              "description": body.description, "tags": body.tags})
    response: dict[str, Any] = {"id": prompt_id}
    if body.initial_version:
        # Never log template text — version metadata only.
        record_audit_event(ctx, "prompt_version.create", "prompt_version", version_id,
                           after={"prompt_id": prompt_id, "version_number": version_number,
                                  "label": body.initial_version.label or "stable"})
        response["version_id"] = version_id
    return response


@router.put("/prompts/{prompt_id}")
async def update_prompt(
    prompt_id: str,
    body: UpdatePromptBody,
    ctx: Annotated[UserContext, Depends(get_user_context)],
):
    db = _user_client(ctx.jwt_token)
    updates: dict[str, Any] = {}
    if body.name is not None:
        updates["p_name"] = body.name
    if body.description is not None:
        updates["p_description"] = body.description
    if body.tags is not None:
        updates["p_tags"] = body.tags
    result = db.schema("api").rpc("update_prompt", {"p_id": prompt_id, **updates}).execute()
    record_audit_event(ctx, "prompt.update", "prompt", prompt_id, after=updates)
    return {"updated": True}


@router.delete("/prompts/{prompt_id}")
async def delete_prompt(
    prompt_id: str,
    ctx: Annotated[UserContext, Depends(get_user_context)],
):
    db = _user_client(ctx.jwt_token)
    result = db.schema("api").rpc("delete_prompt", {"p_id": prompt_id}).execute()
    record_audit_event(ctx, "prompt.delete", "prompt", prompt_id)
    return {"deleted": True}


@router.post("/prompts/{prompt_id}/restore")
async def restore_prompt(
    prompt_id: str,
    ctx: Annotated[UserContext, Depends(get_user_context)],
):
    db = _user_client(ctx.jwt_token)
    db.schema("api").rpc("restore_prompt", {"p_id": prompt_id}).execute()
    record_audit_event(ctx, "prompt.restore", "prompt", prompt_id)
    return {"restored": True}


@router.get("/prompts/{prompt_id}/versions")
async def list_versions(
    prompt_id: str,
    ctx: Annotated[UserContext, Depends(get_user_context)],
):
    db = _service_client()
    prompt_check = (
        db.schema("private")
        .from_("prompts")
        .select("id")
        .eq("id", prompt_id)
        .eq("organisation_id", ctx.org_id)
        .maybe_single()
        .execute()
    )
    if not prompt_check.data:
        raise HTTPException(status_code=404, detail="Prompt not found")
    result = (
        db.schema("private")
        .from_("prompt_versions_with_template")
        .select("id, version_number, label, is_stable, created_at, template_text")
        .eq("prompt_id", prompt_id)
        .order("version_number", desc=True)
        .execute()
    )
    return {"data": result.data or []}


def _create_version(ctx: UserContext, prompt_id: str, body: CreateVersionBody) -> tuple[str | None, int]:
    """Create the next version through the user-path RPC; returns (version_id, version_number)."""
    reader = _service_client()
    db = _user_client(ctx.jwt_token)
    version_count = (
        reader.schema("private")
        .from_("prompt_versions")
        .select("id", count="exact")
        .eq("prompt_id", prompt_id)
        .execute()
    )
    next_version = (version_count.count or 0) + 1

    variable_schema = {v["name"]: {"type": v.get("type", "string")} for v in body.variable_definitions} if body.variable_definitions else {}

    result = db.schema("private").rpc("create_prompt_version_with_vault", {
        "p_prompt_id": prompt_id,
        "p_version_number": next_version,
        "p_label": body.label or "stable",
        "p_template_text": body.user_prompt_template,
        "p_variable_schema": variable_schema,
    }).execute()

    rows = result.data or []
    version_id = rows[0]["id"] if rows else None
    return version_id, next_version


@router.post("/prompts/{prompt_id}/versions", status_code=201)
async def create_version(
    prompt_id: str,
    body: CreateVersionBody,
    ctx: Annotated[UserContext, Depends(get_user_context)],
):
    # Signed-in users have no direct access to `private` tables (migration 20261130120000), so the
    # prechecks read through the service client with an explicit organisation filter. The version
    # itself is still created by the user-path RPC, which checks the organisation again.
    reader = _service_client()
    prompt_check = (
        reader.schema("private")
        .from_("prompts")
        .select("id")
        .eq("id", prompt_id)
        .eq("organisation_id", ctx.org_id)
        .is_("deleted_at", "null")
        .maybe_single()
        .execute()
    )
    if not prompt_check or not prompt_check.data:
        raise HTTPException(status_code=404, detail="Prompt not found")

    version_id, next_version = _create_version(ctx, prompt_id, body)
    # Never log template text — version metadata only.
    record_audit_event(ctx, "prompt_version.create", "prompt_version", version_id,
                       after={"prompt_id": prompt_id, "version_number": next_version, "label": body.label or "stable"})
    return {"id": version_id}


@router.post("/prompts/{prompt_id}/versions/{version_id}/promote")
async def promote_version(
    prompt_id: str,
    version_id: str,
    ctx: Annotated[UserContext, Depends(require_role("admin"))],
):
    # Same function as the SDK/CI route: role check, history, audit and webhooks.
    try:
        await promotion.promote(ctx, prompt_id, version_id=version_id)
    except PromotionError as exc:
        return JSONResponse(exc.payload, status_code=exc.status_code)
    return {"promoted": True, "prompt_version_id": version_id}
