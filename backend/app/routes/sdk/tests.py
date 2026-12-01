"""SDK routes: run-tests — port of supabase/functions/run-tests."""
from __future__ import annotations

import datetime
import re
import uuid
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from app.auth.dependencies import _service_client, get_unrestricted_context
from app.config import get_settings
from app.models.auth import ApiKeyContext, UserContext
from app.redis_client import quota_exhausted

router = APIRouter()

_TEMPLATE_VAR_RE = re.compile(r"\{\{(\w+)\}\}")


_ASYNC_BYOK_DETAIL = (
    "Inline BYOK keys (byok_keys) cannot be used for asynchronous runs. "
    "Omit byok_keys for this run to use the provider key saved in the dashboard (Settings \u2192 Provider Keys), "
    "or keep the run to at most 4 prompt \u00d7 model invocations so it runs synchronously."
)


class RunTestsBody(BaseModel):
    prompts: list[dict]
    models: list[str]
    evaluator: bool = False
    reference_answer: str | None = None
    async_: bool = False
    idempotency_key: str | None = None
    max_estimated_cost_usd: float | None = None
    byok_keys: dict[str, str] | None = None

    model_config = {"populate_by_name": True}


def _resolve_prompt_version(db: Any, prompt_ref: dict, org_id: str) -> dict | None:
    """Resolve a prompt version row from slug/version/tag/is_stable."""
    slug = prompt_ref.get("slug")
    version = prompt_ref.get("version")
    tag = prompt_ref.get("tag")
    is_stable = prompt_ref.get("is_stable", False)

    if not slug:
        return None

    q = (
        db.schema("private")
        .from_("prompt_versions_with_template")
        .select(
            "id, version_number, system_prompt, template_text,"
            " prompts!prompt_versions_prompt_id_fkey(id, slug, organisation_id)"
        )
        .eq("prompts.slug", slug)
        .eq("prompts.organisation_id", org_id)
    )
    if version is not None:
        q = q.eq("version_number", version)
    elif tag:
        q = q.eq("label", tag)
    elif is_stable:
        q = q.eq("is_stable", True)

    result = q.order("version_number", desc=True).limit(1).execute()
    rows = result.data or []
    return rows[0] if rows else None


def _interpolate(template: str, variables: dict[str, Any]) -> str:
    for k, v in variables.items():
        template = template.replace("{{" + k + "}}", str(v))
    return template


def _missing_vars(template: str, variables: dict) -> list[str]:
    required = _TEMPLATE_VAR_RE.findall(template or "")
    return [v for v in required if v not in variables]


async def _resolve_byok_key(db: Any, org_id: str, provider: str, byok_keys: dict | None) -> str | None:
    if byok_keys:
        wanted = (provider or "").lower()
        for name, value in byok_keys.items():
            if name.lower() == wanted:
                return value
    res = (
        db.schema("private")
        .from_("api_keys")
        .select("byok_vault_secret_id")
        .eq("organisation_id", org_id)
        .eq("byok_provider", provider)
        .is_("revoked_at", "null")
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows or not rows[0].get("byok_vault_secret_id"):
        return None
    secret_id = rows[0]["byok_vault_secret_id"]
    rpc_res = db.rpc("byok_get_secret", {"p_id": secret_id}).execute()
    return rpc_res.data if isinstance(rpc_res.data, str) else None


async def _invoke_model(invocation_url: str, model_id: str, api_key: str,
                        system_prompt: str | None, user_prompt: str) -> dict:
    import time
    messages = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": user_prompt})

    start = time.monotonic()
    async with httpx.AsyncClient(timeout=120) as client:
        resp = await client.post(
            invocation_url,
            json={"model": model_id, "messages": messages, "max_tokens": 2048, "temperature": 0.7},
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        )
        resp.raise_for_status()
    latency_ms = int((time.monotonic() - start) * 1000)
    data = resp.json()
    return {
        "output_text": data["choices"][0]["message"]["content"],
        "input_tokens": data.get("usage", {}).get("prompt_tokens", 0),
        "output_tokens": data.get("usage", {}).get("completion_tokens", 0),
        "latency_ms": latency_ms,
    }


async def _enqueue_job(job_name: str, **kwargs) -> None:
    from app.queue import enqueue
    await enqueue(job_name, **kwargs)


@router.post("/tests")
async def run_tests(
    body: RunTestsBody,
    request: Request,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    s = get_settings()
    db = _service_client()
    org_id = ctx.org_id

    # Rate limit check via Redis
    redis = getattr(request.app.state, "redis", None)
    if redis:
        quota_key = f"lx:{s.ENVIRONMENT}:quota:{org_id}"
        if await quota_exhausted(redis, quota_key):
            raise HTTPException(status_code=429, detail="Rate limit exceeded")

    # Resolve prompt versions
    resolved_prompts = []
    for prompt_ref in body.prompts:
        pv = _resolve_prompt_version(db, prompt_ref, org_id)
        if not pv:
            raise HTTPException(
                status_code=404,
                detail=f"Prompt version not found: {prompt_ref.get('slug')}",
            )
        variables = prompt_ref.get("variables") or {}
        user_tpl = pv.get("template_text") or ""
        missing = _missing_vars(user_tpl, variables)
        if missing:
            raise HTTPException(
                status_code=422,
                detail=f"Missing template variables: {missing}",
            )
        resolved_prompts.append({"pv": pv, "variables": variables, "ref": prompt_ref})

    # Load model configs
    mc_res = (
        db.schema("private")
        .from_("model_configurations")
        .select("model_id, provider, invocation_url, input_cost_per_1k, output_cost_per_1k")
        .eq("is_active", True)
        .in_("model_id", body.models)
        .execute()
    )
    models = {m["model_id"]: m for m in (mc_res.data or [])}

    total_invocations = len(resolved_prompts) * len(body.models)
    run_async = body.async_ or total_invocations > 4

    # Inline BYOK keys are never forwarded to queued jobs; reject rather than silently drop.
    # Runs before any DB write or enqueue. Only keys for providers actually used by a
    # requested model count (a globally configured unused key must not block the run).
    if run_async and body.byok_keys:
        used_providers = {
            (models[m].get("provider") or "").lower() for m in body.models if m in models
        }
        if any(p.lower() in used_providers for p in body.byok_keys):
            raise HTTPException(status_code=400, detail=_ASYNC_BYOK_DETAIL)

    # Create test_run record
    run_id = str(uuid.uuid4())
    db.schema("private").from_("test_runs").insert({
        "id": run_id,
        "organisation_id": org_id,
        "status": "pending",
        "model_ids": body.models,
    }).execute()

    # Create one comparison per prompt
    comparisons = []
    for rp in resolved_prompts:
        pv = rp["pv"]
        variables = rp["variables"]
        cmp_id = str(uuid.uuid4())
        user_prompt = _interpolate(pv.get("template_text") or "", variables)
        db.schema("private").from_("comparisons").insert({
            "id": cmp_id,
            "organisation_id": org_id,
            "test_run_id": run_id,
            "prompt_version_id": pv["id"],
            "model_ids": body.models,
            "variable_values": variables,
            "raw_prompt_text": user_prompt,
            "status": "pending",
            "eval_criteria": body.evaluator,
        }).execute()
        comparisons.append({"cmp_id": cmp_id, "pv": pv, "variables": variables, "user_prompt": user_prompt})

    if run_async:
        for cmp in comparisons:
            await _enqueue_job("run_comparison", comparison_id=cmp["cmp_id"], result_ids=[])
        return {"run_id": run_id, "status": "queued", "comparison_ids": [c["cmp_id"] for c in comparisons]}

    # Sync execution
    all_results = []
    for cmp in comparisons:
        cmp_id = cmp["cmp_id"]
        pv = cmp["pv"]
        system_prompt = pv.get("system_prompt")
        user_prompt = cmp["user_prompt"]
        cmp_results = []

        db.schema("private").from_("comparisons").update({"status": "running"}).eq("id", cmp_id).execute()

        for model_id in body.models:
            model = models.get(model_id)
            if not model:
                cmp_results.append({"model_id": model_id, "status": "failed", "error": "Model config not found"})
                continue

            api_key = await _resolve_byok_key(db, org_id, model["provider"], body.byok_keys) or ""
            try:
                inv = await _invoke_model(model["invocation_url"], model_id, api_key, system_prompt, user_prompt)
                cost_usd = (
                    inv["input_tokens"] * model.get("input_cost_per_1k", 0) / 1000
                    + inv["output_tokens"] * model.get("output_cost_per_1k", 0) / 1000
                )
                ins = db.schema("private").from_("comparison_results").insert({
                    "comparison_id": cmp_id,
                    "model_id": model_id,
                    "output_text": inv["output_text"],
                    "input_tokens": inv["input_tokens"],
                    "output_tokens": inv["output_tokens"],
                    "latency_ms": inv["latency_ms"],
                    "cost_usd": cost_usd,
                    "invocation_source": "byok",
                }).select("id").execute()
                result_id = (ins.data or [{}])[0].get("id")

                # Insert token_usage
                db.schema("private").from_("token_usage").insert({
                    "organisation_id": org_id,
                    "model_id": model_id,
                    "input_tokens": inv["input_tokens"],
                    "output_tokens": inv["output_tokens"],
                    "recorded_at": datetime.datetime.utcnow().isoformat(),
                    "comparison_id": cmp_id,
                    "cost_usd": cost_usd,
                    "api_key_id": ctx.api_key_id if isinstance(ctx, ApiKeyContext) else None,
                    "user_id": ctx.user_id if isinstance(ctx, UserContext) else None,
                }).execute()

                # Enqueue scoring
                if body.evaluator and result_id and redis:
                    await _enqueue_job("score_outputs", result_id=result_id, comparison_id=cmp_id)

                cmp_results.append({
                    "model_id": model_id,
                    "status": "success",
                    "output": inv["output_text"],
                    "input_tokens": inv["input_tokens"],
                    "output_tokens": inv["output_tokens"],
                    "latency_ms": inv["latency_ms"],
                    "estimated_cost_usd": cost_usd,
                })
            except Exception as exc:
                cmp_results.append({"model_id": model_id, "status": "failed", "error": str(exc)})

        any_ok = any(r["status"] == "success" for r in cmp_results)
        db.schema("private").from_("comparisons").update(
            {"status": "complete" if any_ok else "failed"}
        ).eq("id", cmp_id).execute()

        all_results.append({"comparison_id": cmp_id, "results": cmp_results})

    return {"run_id": run_id, "status": "complete", "comparisons": all_results}


@router.get("/tests/{run_id}")
async def get_test_run(
    run_id: str,
    ctx: Annotated[UserContext | ApiKeyContext, Depends(get_unrestricted_context)],
):
    db = _service_client()
    org_id = ctx.org_id

    run_res = (
        db.schema("private").from_("test_runs")
        .select("id, status, organisation_id")
        .eq("id", run_id)
        .eq("organisation_id", org_id)
        .maybe_single()
        .execute()
    )
    if not run_res or not run_res.data:
        raise HTTPException(status_code=404, detail="Test run not found")

    run = run_res.data

    cmp_res = (
        db.schema("private").from_("comparisons")
        .select("id, status, model_ids")
        .eq("test_run_id", run_id)
        .execute()
    )
    comparison_ids = [c["id"] for c in (cmp_res.data or [])]

    results_res = (
        db.schema("private").from_("comparison_results")
        .select("comparison_id, model_id, output_text, input_tokens, output_tokens, latency_ms, cost_usd, composite_score, error_message, invocation_source")
        .in_("comparison_id", comparison_ids)
        .execute()
    ) if comparison_ids else None

    results = results_res.data if results_res else []

    all_complete = all(c["status"] in ("complete", "failed") for c in (cmp_res.data or []))
    status = run["status"] if not all_complete else ("complete" if any(r.get("output_text") for r in results) else "failed")

    return {
        "run_id": run_id,
        "status": status,
        "results": [
            {
                "comparison_id": r["comparison_id"],
                "model_id": r["model_id"],
                "output": r.get("output_text") or "",
                "input_tokens": r.get("input_tokens") or 0,
                "output_tokens": r.get("output_tokens") or 0,
                "total_tokens": (r.get("input_tokens") or 0) + (r.get("output_tokens") or 0),
                "estimated_cost_usd": float(r.get("cost_usd") or 0),
                "latency_ms": r.get("latency_ms") or 0,
                "evaluator_score": {"composite_score": r["composite_score"], "component_scores": {}} if r.get("composite_score") else None,
                "error_message": r.get("error_message"),
                "invocation_source": r.get("invocation_source") or "byok",
            }
            for r in results
        ],
    }
