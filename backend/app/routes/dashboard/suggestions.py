"""Dashboard routes: suggestions."""
from __future__ import annotations

import json
import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app.auth.dependencies import (
    _service_client,
    _user_client,
    get_unrestricted_context,
    require_write_access,
)
from app.config import get_settings
from app.evaluator.judge import invoke_judge
from app.models.auth import ApiKeyContext, UserContext
from app.services.audit import record_audit_event

router = APIRouter()

VALID_EVENT_TYPES = {
    "viewed", "previewed", "applied", "dismissed", "feedback_positive", "feedback_negative",
}


class FeedbackBody(BaseModel):
    event_type: str


class ApplySuggestionBody(BaseModel):
    pass


class GenerateSuggestionsBody(BaseModel):
    comparison_id: str


@router.post("/suggestions/generate")
async def generate_suggestions(
    body: GenerateSuggestionsBody,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    require_write_access(ctx)
    org_id = ctx.org_id
    db = _service_client()
    settings = get_settings()

    cmp = (
        db.schema("private")
        .from_("comparisons")
        .select("id, prompt_version_id, status")
        .eq("id", body.comparison_id)
        .eq("organisation_id", org_id)
        .maybe_single()
        .execute()
        .data
    )
    if not cmp:
        raise HTTPException(404, "Comparison not found")
    if cmp["status"] not in ("complete", "partial"):
        raise HTTPException(400, "Comparison not yet completed")

    results = (
        db.schema("private")
        .from_("comparison_results")
        .select("model_id, output_text, composite_score, scores")
        .eq("comparison_id", body.comparison_id)
        .execute()
        .data or []
    )

    pv = (
        db.schema("private")
        .from_("prompt_versions_with_template")
        .select("template_text, system_prompt")
        .eq("id", cmp["prompt_version_id"])
        .single()
        .execute()
        .data
    )

    results_summary = "\n".join(
        f"Model: {r['model_id']}, Score: {r.get('composite_score')}, Output: {(r.get('output_text') or '')[:200]}"
        for r in results
    )
    prompt_text = f"""You are a prompt engineering expert.

Original prompt:
{pv.get('template_text', '')}

Comparison results:
{results_summary}

Suggest 2-3 prompt improvements. For each suggestion, output JSON with keys: revised_prompt_text, rationale, confidence (0-1), estimated_token_direction (up/down/same)."""

    try:
        resp = await invoke_judge(
            base_url=settings.GROQ_BASE_URL,
            model=settings.GROQ_JUDGE_MODEL,
            system_prompt="You are a prompt engineering expert.",
            user_prompt=prompt_text,
            api_key=settings.GROQ_API_KEY,
            max_tokens=1024,
        )
        match = re.search(r'\[.*\]', resp.output, re.DOTALL)
        if not match:
            return {"suggestions": [], "error": "generation failed"}
        parsed = json.loads(match.group())
    except Exception:
        return {"suggestions": [], "error": "generation failed"}

    inserted = []
    for s in parsed:
        try:
            row_result = (
                db.schema("private")
                .from_("prompt_suggestions")
                .insert({
                    "organisation_id": org_id,
                    "comparison_id": body.comparison_id,
                    "prompt_version_id": cmp["prompt_version_id"],
                    "revised_prompt_text": s.get("revised_prompt_text"),
                    "rationale": s.get("rationale"),
                    "confidence": s.get("confidence"),
                    "estimated_token_direction": s.get("estimated_token_direction"),
                })
                .select("id, revised_prompt_text, rationale, confidence, estimated_token_direction")
                .execute()
            )
            row = row_result.data[0] if row_result.data else None
            if row:
                inserted.append(row)
        except Exception:
            continue

    return {"suggestions": inserted}


@router.get("/suggestions")
async def list_suggestions(
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
    comparison_id: str = Query(...),
):
    db = _service_client()
    result = (
        db.schema("private")
        .from_("prompt_suggestions")
        .select("id, revised_prompt_text, rationale, confidence, estimated_token_direction, created_at")
        .eq("organisation_id", ctx.org_id)
        .eq("comparison_id", comparison_id)
        .execute()
    )
    return {"suggestions": result.data or []}


@router.post("/suggestions/{suggestion_id}/apply")
async def apply_suggestion(
    suggestion_id: str,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    require_write_access(ctx)
    org_id = ctx.org_id
    user_id = ctx.user_id if isinstance(ctx, UserContext) else None

    db = _service_client()

    internal_user_result = None
    if user_id:
        internal_user_result = (
            db.schema("private")
            .from_("users")
            .select("id")
            .eq("supabase_auth_id", user_id)
            .maybe_single()
            .execute()
        )
    internal_user_id = internal_user_result.data["id"] if internal_user_result and internal_user_result.data else None

    suggestion_result = (
        db.schema("private")
        .from_("prompt_suggestions")
        .select("id, organisation_id, prompt_version_id, revised_prompt_text, revised_system_prompt")
        .eq("id", suggestion_id)
        .eq("organisation_id", org_id)
        .maybe_single()
        .execute()
    )
    suggestion = suggestion_result.data
    if not suggestion:
        raise HTTPException(status_code=404, detail="Suggestion not found")

    if not isinstance(ctx, UserContext):
        raise HTTPException(status_code=403, detail="Apply suggestion requires user authentication")

    if not suggestion.get("prompt_version_id"):
        raise HTTPException(status_code=400, detail="No prompt_version_id on suggestion — cannot create version")

    pv_result = (
        db.schema("private")
        .from_("prompt_versions")
        .select("prompt_id, version_number")
        .eq("id", suggestion["prompt_version_id"])
        .single()
        .execute()
    )
    pv = pv_result.data
    if not pv:
        raise HTTPException(status_code=404, detail="Prompt version not found")

    latest_result = (
        db.schema("private")
        .from_("prompt_versions")
        .select("version_number")
        .eq("prompt_id", pv["prompt_id"])
        .order("version_number", desc=True)
        .limit(1)
        .maybe_single()
        .execute()
    )
    latest = latest_result.data
    version_number = (latest["version_number"] if latest else 0) + 1

    user_db = _user_client(ctx.jwt_token)
    result = user_db.schema("private").rpc("create_prompt_version_with_vault", {
        "p_prompt_id": pv["prompt_id"],
        "p_version_number": version_number,
        "p_label": "draft",
        "p_template_text": suggestion["revised_prompt_text"] or "",
        "p_variable_schema": {},
    }).execute()
    rows = result.data or []
    new_version = rows[0] if rows else None
    if not new_version:
        raise HTTPException(status_code=500, detail="Failed to create version")

    (
        db.schema("private")
        .from_("prompt_suggestions")
        .update({"applied_version_id": new_version["id"]})
        .eq("id", suggestion_id)
        .execute()
    )
    (
        db.schema("private")
        .from_("suggestion_events")
        .insert({"suggestion_id": suggestion_id, "event_type": "applied", "user_id": internal_user_id})
        .execute()
    )

    # Never log template text — version metadata only.
    record_audit_event(ctx, "suggestion.apply", "prompt_version", new_version["id"],
                       after={"suggestion_id": suggestion_id, "prompt_id": pv["prompt_id"],
                              "version_number": version_number, "label": "draft"})
    return {"new_version_id": new_version["id"]}


@router.post("/suggestions/{suggestion_id}/feedback")
async def record_feedback(
    suggestion_id: str,
    body: FeedbackBody,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    require_write_access(ctx)
    if body.event_type not in VALID_EVENT_TYPES:
        raise HTTPException(status_code=400, detail=f"event_type must be one of: {', '.join(VALID_EVENT_TYPES)}")

    org_id = ctx.org_id
    user_id = ctx.user_id if isinstance(ctx, UserContext) else None

    db = _service_client()

    internal_user_result = None
    if user_id:
        internal_user_result = (
            db.schema("private")
            .from_("users")
            .select("id")
            .eq("supabase_auth_id", user_id)
            .maybe_single()
            .execute()
        )
    internal_user_id = internal_user_result.data["id"] if internal_user_result and internal_user_result.data else None

    suggestion_result = (
        db.schema("private")
        .from_("prompt_suggestions")
        .select("id")
        .eq("id", suggestion_id)
        .eq("organisation_id", org_id)
        .maybe_single()
        .execute()
    )
    if not suggestion_result.data:
        raise HTTPException(status_code=404, detail="Suggestion not found")

    (
        db.schema("private")
        .from_("suggestion_events")
        .insert({"suggestion_id": suggestion_id, "event_type": body.event_type, "user_id": internal_user_id})
        .execute()
    )
    return {"ok": True}
