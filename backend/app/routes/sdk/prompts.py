"""SDK route: list prompts or fetch single prompt by slug."""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query

from app.auth.dependencies import get_any_context
from app.models.auth import ApiKeyContext, UserContext
from app.auth.dependencies import _service_client

router = APIRouter()


@router.get("/prompts")
async def list_prompts(
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_any_context)],
    slug: str | None = Query(default=None),
    label: str | None = Query(default=None),
    tags: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    org_id = ctx.org_id
    db = _service_client()

    if slug is not None:
        effective_label = label or "stable"
        query = (
            db.schema("private")
            .from_("prompts")
            .select(
                "id, slug,"
                " prompt_versions_with_template!inner(id, version_number, label, is_stable, template_text, variables)"
            )
            .eq("organisation_id", org_id)
            .eq("slug", slug)
        )
        if effective_label == "stable":
            query = query.eq("prompt_versions_with_template.is_stable", True)
        else:
            query = query.eq("prompt_versions_with_template.label", effective_label)

        result = query.maybe_single().execute()
        if not result or not result.data:
            raise HTTPException(status_code=404, detail="Prompt not found")

        p = result.data
        versions = p.get("prompt_versions_with_template", [])
        if not isinstance(versions, list):
            versions = [versions] if versions else []
        if not versions:
            raise HTTPException(status_code=404, detail="Prompt not found")

        v = versions[0]
        return {
            "prompt_id": p["id"],
            "slug": p["slug"],
            "version_id": v["id"],
            "version_number": v["version_number"],
            "label": v.get("label"),
            "template": v.get("template_text"),
            "variable_schema": v.get("variables"),
        }

    offset = (page - 1) * page_size
    tag_list = [t.strip() for t in tags.split(",") if t.strip()] if tags else None

    query = (
        db.schema("private")
        .from_("prompts")
        .select(
            "id, slug, name, description, tags, created_at,"
            " prompt_versions!left(id, version_number, label, is_stable)",
            count="exact",
        )
        .eq("organisation_id", org_id)
        .eq("prompt_versions.is_stable", True)
        .order("created_at", desc=True)
        .range(offset, offset + page_size - 1)
    )
    if tag_list:
        query = query.contains("tags", tag_list)

    result = query.execute()
    rows = result.data or []
    total = result.count or 0

    data = []
    for p in rows:
        versions = p.get("prompt_versions", [])
        if not isinstance(versions, list):
            versions = [versions]
        latest = versions[0] if versions else None
        data.append({
            "id": p["id"],
            "slug": p["slug"],
            "name": p["name"],
            "description": p.get("description"),
            "tags": p.get("tags"),
            "latest_version": {
                "id": latest["id"],
                "version_number": latest["version_number"],
                "label": latest.get("label"),
            } if latest else None,
            "created_at": p["created_at"],
        })

    return {"data": data, "total": total, "page": page, "page_size": page_size}
