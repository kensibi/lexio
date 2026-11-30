"""SDK route: prompt and version management via API key or JWT."""
from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth.dependencies import _service_client, _user_client, get_unrestricted_context
from app.models.auth import ApiKeyContext, UserContext
from app.services.audit import record_audit_event

router = APIRouter()


def _require_write(ctx: UserContext | ApiKeyContext) -> None:
    if isinstance(ctx, ApiKeyContext) and "write" not in ctx.scopes:
        raise HTTPException(status_code=403, detail="API key missing write scope")


class CreatePromptBody(BaseModel):
    slug: str = Field(pattern=r'^[a-z0-9][a-z0-9\-_]{0,63}$')
    name: str
    description: str | None = None
    tags: list[str] = []


class UpdatePromptBody(BaseModel):
    name: str | None = None
    description: str | None = None
    tags: list[str] | None = None


class CreateVersionBody(BaseModel):
    template: str
    label: str = "stable"
    variable_schema: dict[str, Any] | None = None


class UpdateVersionBody(BaseModel):
    label: str


@router.post("/prompts", status_code=201)
async def sdk_create_prompt(
    body: CreatePromptBody,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    _require_write(ctx)
    db = _service_client()
    # created_by is nullable — API-key callers have no user UUID
    created_by = ctx.user_id if isinstance(ctx, UserContext) else None
    result = (
        db.schema("private")
        .from_("prompts")
        .insert({
            "organisation_id": str(ctx.org_id),
            "slug": body.slug,
            "name": body.name,
            "description": body.description,
            "tags": body.tags,
            "created_by": created_by,
        })
        .execute()
    )
    rows = result.data or []
    if not rows:
        raise HTTPException(status_code=500, detail="Failed to create prompt")
    record_audit_event(ctx, "prompt.create", "prompt", rows[0]["id"],
                       after={"slug": body.slug, "name": body.name, "description": body.description})
    return {"id": rows[0]["id"]}


@router.patch("/prompts/{prompt_id}")
async def sdk_update_prompt(
    prompt_id: str,
    body: UpdatePromptBody,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    _require_write(ctx)
    db = _service_client()
    check = (
        db.schema("private").from_("prompts")
        .select("id").eq("id", prompt_id).eq("organisation_id", str(ctx.org_id)).is_("deleted_at", "null")
        .maybe_single().execute()
    )
    if not check.data:
        raise HTTPException(status_code=404, detail="Prompt not found")
    updates: dict[str, Any] = {}
    if body.name is not None:
        updates["name"] = body.name
    if body.description is not None:
        updates["description"] = body.description
    if body.tags is not None:
        updates["tags"] = body.tags
    if not updates:
        # Nothing to change — skip both the DB update and the audit event.
        return {"updated": False}
    db.schema("private").from_("prompts").update(updates).eq("id", prompt_id).execute()
    record_audit_event(ctx, "prompt.update", "prompt", prompt_id, after=updates)
    return {"updated": True}


@router.delete("/prompts/{prompt_id}")
async def sdk_delete_prompt(
    prompt_id: str,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    _require_write(ctx)
    db = _service_client()
    check = (
        db.schema("private").from_("prompts")
        .select("id").eq("id", prompt_id).eq("organisation_id", str(ctx.org_id)).is_("deleted_at", "null")
        .maybe_single().execute()
    )
    if not check.data:
        raise HTTPException(status_code=404, detail="Prompt not found")
    db.schema("private").from_("prompts").update({"deleted_at": "now()"}).eq("id", prompt_id).execute()
    record_audit_event(ctx, "prompt.delete", "prompt", prompt_id)
    return {"deleted": True}


@router.get("/prompts/{prompt_id}/versions")
async def sdk_list_versions(
    prompt_id: str,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    db = _service_client()
    check = (
        db.schema("private").from_("prompts")
        .select("id").eq("id", prompt_id).eq("organisation_id", str(ctx.org_id))
        .maybe_single().execute()
    )
    if not check.data:
        raise HTTPException(status_code=404, detail="Prompt not found")
    result = (
        db.schema("private")
        .from_("prompt_versions_with_template")
        .select("id, version_number, label, is_stable, created_at")
        .eq("prompt_id", prompt_id)
        .order("version_number", desc=True)
        .execute()
    )
    return {"data": result.data or []}


@router.post("/prompts/{prompt_id}/versions", status_code=201)
async def sdk_create_version(
    prompt_id: str,
    body: CreateVersionBody,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    _require_write(ctx)
    db = _service_client()
    check = (
        db.schema("private").from_("prompts")
        .select("id").eq("id", prompt_id).eq("organisation_id", str(ctx.org_id)).is_("deleted_at", "null")
        .maybe_single().execute()
    )
    if not check.data:
        raise HTTPException(status_code=404, detail="Prompt not found")
    count_res = (
        db.schema("private").from_("prompt_versions")
        .select("id", count="exact").eq("prompt_id", prompt_id).execute()
    )
    next_version = (count_res.count or 0) + 1

    if isinstance(ctx, UserContext):
        # JWT path: use the existing user-auth RPC (auth.uid() is set)
        result = _user_client(ctx.jwt_token).schema("private").rpc("create_prompt_version_with_vault", {
            "p_prompt_id": prompt_id,
            "p_version_number": next_version,
            "p_label": body.label,
            "p_template_text": body.template,
            "p_variable_schema": body.variable_schema or {},
        }).execute()
    else:
        # API-key path: use service-role RPC that accepts explicit org_id
        result = db.schema("private").rpc("create_prompt_version_with_vault_service", {
            "p_prompt_id": prompt_id,
            "p_version_number": next_version,
            "p_label": body.label,
            "p_template_text": body.template,
            "p_variable_schema": body.variable_schema or {},
            "p_org_id": str(ctx.org_id),
            "p_api_key_id": str(ctx.api_key_id),
        }).execute()

    rows = result.data or []
    version_id = rows[0]["id"] if rows else None
    # Never log template text — version metadata only.
    record_audit_event(ctx, "prompt_version.create", "prompt_version", version_id,
                       after={"prompt_id": prompt_id, "version_number": next_version, "label": body.label})
    return {"id": version_id}


@router.patch("/prompts/{prompt_id}/versions/{version_id}")
async def sdk_update_version(
    prompt_id: str,
    version_id: str,
    body: UpdateVersionBody,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    _require_write(ctx)
    db = _service_client()
    # Join via prompts to enforce tenant isolation
    check = (
        db.schema("private").from_("prompt_versions")
        .select("id, prompts!inner(organisation_id)")
        .eq("id", version_id)
        .eq("prompt_id", prompt_id)
        .eq("prompts.organisation_id", str(ctx.org_id))
        .maybe_single().execute()
    )
    if not check.data:
        raise HTTPException(status_code=404, detail="Version not found")
    db.schema("private").from_("prompt_versions").update({"label": body.label}).eq("id", version_id).execute()
    record_audit_event(ctx, "prompt_version.update", "prompt_version", version_id,
                       after={"prompt_id": prompt_id, "label": body.label})
    return {"updated": True}


@router.delete("/prompts/{prompt_id}/versions/{version_id}")
async def sdk_delete_version(
    prompt_id: str,
    version_id: str,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    _require_write(ctx)
    db = _service_client()
    # Join via prompts to enforce tenant isolation
    check = (
        db.schema("private").from_("prompt_versions")
        .select("id, prompts!inner(organisation_id)")
        .eq("id", version_id)
        .eq("prompt_id", prompt_id)
        .eq("prompts.organisation_id", str(ctx.org_id))
        .maybe_single().execute()
    )
    if not check.data:
        raise HTTPException(status_code=404, detail="Version not found")
    db.schema("private").from_("prompt_versions").delete().eq("id", version_id).execute()
    record_audit_event(ctx, "prompt_version.delete", "prompt_version", version_id,
                       after={"prompt_id": prompt_id})
    return {"deleted": True}
