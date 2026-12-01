"""SDK routes: list comparisons, get comparison, get result."""
from __future__ import annotations

from typing import Annotated, Any

from app.queue import enqueue
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.auth.dependencies import _service_client, get_unrestricted_context
from app.config import get_settings
from app.models.auth import ApiKeyContext, UserContext

router = APIRouter()


class CreateComparisonBody(BaseModel):
    prompt_version_id: str | None = None
    raw_prompt_text: str | None = Field(default=None, max_length=50000)
    model_ids: list[str] = Field(max_length=20)
    variables: dict | None = None
    eval_criteria: list[dict] | None = None
    sample_inputs: list[dict] | None = None
    # Untyped on purpose: any truthy value is rejected with a 400, so a malformed value
    # never reaches FastAPI's 422 (which would echo the input, i.e. the key).
    byok_keys: Any = None


@router.post("/comparisons")
async def create_comparison(
    body: CreateComparisonBody,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    if not body.prompt_version_id and not body.raw_prompt_text:
        raise HTTPException(status_code=400, detail="prompt_version_id or raw_prompt_text is required")
    if not (1 <= len(body.model_ids) <= 5):
        raise HTTPException(status_code=400, detail="model_ids must have 1–5 entries")
    if isinstance(ctx, ApiKeyContext) and "write" not in ctx.scopes:
        raise HTTPException(status_code=403, detail="API key requires 'write' scope")

    if body.byok_keys:
        raise HTTPException(
            status_code=400,
            detail=(
                "Inline BYOK keys (byok_keys) are not supported on POST /sdk/comparisons, "
                "which always runs asynchronously. "
                "Save the provider key in the dashboard (Settings \u2192 Provider Keys)."
            ),
        )

    org_id = ctx.org_id
    db = _service_client()
    settings = get_settings()

    insert_payload: dict = {
        "organisation_id": org_id,
        "model_ids": body.model_ids,
        "variable_values": body.variables or {},
        "status": "pending",
    }
    if body.prompt_version_id:
        insert_payload["prompt_version_id"] = body.prompt_version_id
    if body.raw_prompt_text:
        insert_payload["raw_prompt_text"] = body.raw_prompt_text
    if body.eval_criteria:
        insert_payload["eval_criteria"] = body.eval_criteria

    result = (
        db.schema("private")
        .from_("comparisons")
        .insert(insert_payload)
        .select("id")
        .execute()
    )
    comparison_id = result.data[0]["id"]

    await enqueue("run_comparison", comparison_id=comparison_id)

    return {"comparison_id": comparison_id, "status": "pending"}


@router.get("/comparisons")
async def list_comparisons(
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
    status: str | None = Query(default=None),
    prompt_slug: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    org_id = ctx.org_id
    offset = (page - 1) * page_size

    db = _service_client()
    query = (
        db.schema("private")
        .from_("comparisons")
        .select(
            "id, status, model_ids, created_at, completed_at, prompt_version_id,"
            " prompt_versions!comparisons_prompt_version_id_fkey(prompts(slug))",
            count="exact",
        )
        .eq("organisation_id", org_id)
        .order("created_at", desc=True)
        .range(offset, offset + page_size - 1)
    )
    if status:
        query = query.eq("status", status)
    if prompt_slug:
        query = query.eq("prompt_versions.prompts.slug", prompt_slug)

    result = query.execute()
    rows = result.data or []
    total = result.count or 0

    data = []
    for c in rows:
        pv = c.get("prompt_versions") or {}
        prompt = pv.get("prompts") if isinstance(pv, dict) else None
        data.append({
            "id": c["id"],
            "status": c["status"],
            "model_ids": c.get("model_ids"),
            "created_at": c["created_at"],
            "completed_at": c.get("completed_at"),
            "prompt_version_id": c.get("prompt_version_id"),
            "prompt_slug": prompt.get("slug") if isinstance(prompt, dict) else None,
        })

    return {"data": data, "total": total, "page": page, "page_size": page_size}


@router.get("/comparisons/{comparison_id}")
async def get_comparison(
    comparison_id: str,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    org_id = ctx.org_id
    db = _service_client()

    cmp_result = (
        db.schema("private")
        .from_("comparisons")
        .select("id, status, model_ids, created_at, completed_at, prompt_version_id")
        .eq("id", comparison_id)
        .eq("organisation_id", org_id)
        .maybe_single()
        .execute()
    )
    comparison = cmp_result.data
    if not comparison:
        raise HTTPException(status_code=404, detail="Comparison not found")

    results_result = (
        db.schema("private")
        .from_("comparison_results")
        .select(
            "model_id, output_text, input_tokens, output_tokens, cost_usd,"
            " latency_ms, scores, composite_score, error_message, invocation_source"
        )
        .eq("comparison_id", comparison_id)
        .order("model_id")
        .execute()
    )
    results = results_result.data or []

    return {"comparison": comparison, "results": results}


@router.get("/comparisons/{comparison_id}/result")
async def get_comparison_result(
    comparison_id: str,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    org_id = ctx.org_id
    db = _service_client()

    cmp_result = (
        db.schema("private")
        .from_("comparisons")
        .select("id, organisation_id, status, model_ids, created_at, completed_at")
        .eq("id", comparison_id)
        .eq("organisation_id", org_id)
        .maybe_single()
        .execute()
    )
    comparison = cmp_result.data
    if not comparison:
        raise HTTPException(status_code=404, detail="Run not found")

    if comparison["status"] in ("pending", "running"):
        return {"run_id": comparison_id, "status": comparison["status"], "results": []}

    results_result = (
        db.schema("private")
        .from_("comparison_results")
        .select(
            "model_id, output_text, input_tokens, output_tokens, cost_usd,"
            " latency_ms, scores, composite_score, error_message, invocation_source"
        )
        .eq("comparison_id", comparison_id)
        .order("model_id")
        .execute()
    )
    raw = results_result.data or []

    shaped = [
        {
            "model_id": r["model_id"],
            "output": r["output_text"],
            "input_tokens": r["input_tokens"],
            "output_tokens": r["output_tokens"],
            "total_tokens": (r["input_tokens"] or 0) + (r["output_tokens"] or 0),
            "estimated_cost_usd": float(r["cost_usd"] or 0),
            "latency_ms": r["latency_ms"],
            "evaluator_score": {
                "composite_score": float(r["composite_score"]),
                "component_scores": r["scores"] or {},
            } if r["composite_score"] is not None else None,
            "error_message": r.get("error_message"),
            "invocation_source": r.get("invocation_source"),
        }
        for r in raw
    ]

    return {
        "run_id": comparison_id,
        "status": comparison["status"],
        "created_at": comparison["created_at"],
        "completed_at": comparison.get("completed_at"),
        "results": shaped,
    }
