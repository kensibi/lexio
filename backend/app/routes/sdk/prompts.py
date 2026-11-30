"""SDK route: list prompts or fetch single prompt by slug."""
from __future__ import annotations

import time
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query

from app.auth.dependencies import get_any_context, _service_client
from app.models.auth import ApiKeyContext, UserContext
from app.tracing import set_prompt

router = APIRouter()


async def _log_invocation(
    org_id: str,
    prompt_id: str | None,
    version_id: str | None,
    api_key_id: str | None,
    slug: str | None,
    label: str | None,
    latency_ms: int,
    status_code: int,
) -> None:
    try:
        db = _service_client()
        db.schema("private").from_("sdk_invocations").insert({
            "org_id": str(org_id),
            "prompt_id": str(prompt_id) if prompt_id else None,
            "version_id": str(version_id) if version_id else None,
            "api_key_id": str(api_key_id) if api_key_id else None,
            "slug": slug,
            "label": label,
            "latency_ms": latency_ms,
            "status_code": status_code,
        }).execute()
    except Exception:
        pass


@router.get("/prompts")
async def list_prompts(
    background: BackgroundTasks,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_any_context)],
    slug: str | None = Query(default=None),
    label: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    version: int | None = Query(default=None, ge=1),
    tags: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    t0 = time.monotonic()
    org_id = ctx.org_id
    db = _service_client()
    api_key_id = ctx.api_key_id if isinstance(ctx, ApiKeyContext) else None
    # None = no restriction. A key limited to specific prompts only sees those.
    allowed_prompt_ids = (
        {str(p) for p in ctx.prompt_ids}
        if isinstance(ctx, ApiKeyContext) and ctx.prompt_ids is not None
        else None
    )

    if slug is not None:
        set_prompt(slug)  # well-formed slugs only; recorded even if not found, so a 404 counts per prompt
        # SDK releases send `tag`; treat it as an alias for `label` (label wins).
        requested_label = label or tag
        # An explicit version selects by version_number; otherwise default to stable.
        effective_label = requested_label or (None if version is not None else "stable")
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
        if version is not None:
            query = query.eq("prompt_versions_with_template.version_number", version)
        if effective_label == "stable":
            query = query.eq("prompt_versions_with_template.is_stable", True)
        elif effective_label is not None:
            query = query.eq("prompt_versions_with_template.label", effective_label)

        result = query.maybe_single().execute()
        if not result or not result.data:
            raise HTTPException(status_code=404, detail="Prompt not found")

        p = result.data
        if allowed_prompt_ids is not None and str(p["id"]) not in allowed_prompt_ids:
            # A key restricted to specific prompts cannot read any other prompt.
            raise HTTPException(status_code=404, detail="Prompt not found")
        versions = p.get("prompt_versions_with_template", [])
        if not isinstance(versions, list):
            versions = [versions] if versions else []
        if not versions:
            raise HTTPException(status_code=404, detail="Prompt not found")

        v = versions[0]
        background.add_task(
            _log_invocation,
            org_id, p["id"], v["id"], api_key_id,
            slug, effective_label,
            int((time.monotonic() - t0) * 1000), 200,
        )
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
    if allowed_prompt_ids is not None:
        query = query.in_("id", sorted(allowed_prompt_ids))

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

    background.add_task(
        _log_invocation,
        org_id, None, None, api_key_id,
        None, None,
        int((time.monotonic() - t0) * 1000), 200,
    )
    return {"data": data, "total": total, "page": page, "page_size": page_size}
