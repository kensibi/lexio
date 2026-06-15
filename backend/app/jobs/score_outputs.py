"""ARQ job: score_outputs — port of supabase/functions/score-outputs."""
from __future__ import annotations

from typing import Any

from supabase import create_client

from app.config import get_settings
from app.evaluator.pae import run_pae

CRITERION_SYSTEM_PROMPT = (
    "You are an impartial evaluator scoring a language model output on a single criterion.\n"
    "First write exactly two sentences explaining your reasoning. Then output a JSON object on the final line.\n"
    'Required JSON format:\n{"score": <integer 1-5>, "max": 5, "reasoning": "<your two sentences combined>"}'
)


def _supabase():
    s = get_settings()
    return create_client(s.SUPABASE_URL, s.SUPABASE_SERVICE_ROLE_KEY)


async def _resolve_byok_key(private, org_id: str, provider: str) -> str | None:
    res = (
        private.from_("api_keys")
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
    db = _supabase()
    rpc_res = db.rpc("byok_get_secret", {"secret_id": secret_id}).execute()
    return (rpc_res.data or {}).get("secret")


def _interpolate(template: str, variables: dict[str, Any]) -> str:
    for k, v in variables.items():
        template = template.replace("{{" + k + "}}", str(v))
    return template


async def score_outputs(
    ctx: dict,
    result_id: str,
    comparison_id: str,
    reference_answer: str | None = None,
) -> dict:
    settings = get_settings()
    db = _supabase()
    private = db.schema("private")

    # Load comparison
    cmp_res = (
        private.from_("comparisons")
        .select(
            "organisation_id, eval_criteria, eval_model_id, prompt_version_id, "
            "raw_prompt_text, variable_values"
        )
        .eq("id", comparison_id)
        .single()
        .execute()
    )
    comparison = cmp_res.data
    if not comparison:
        return {"error": "comparison not found"}

    eval_criteria: list[dict] = comparison.get("eval_criteria") or []
    if not eval_criteria:
        return {"skipped": True, "reason": "no eval_criteria"}

    # Load result
    result_res = (
        private.from_("comparison_results")
        .select("output_text, scores")
        .eq("id", result_id)
        .single()
        .execute()
    )
    result = result_res.data
    if not result or not result.get("output_text"):
        return {"skipped": True, "reason": "no output_text"}

    # Skip if already scored
    if (result.get("scores") or {}).get("eval_model_id"):
        return {"skipped": True, "reason": "already scored"}

    # Resolve user prompt
    user_prompt: str = comparison.get("raw_prompt_text") or ""
    if comparison.get("prompt_version_id"):
        pv_res = (
            private.from_("prompt_versions")
            .select("user_prompt_template")
            .eq("id", comparison["prompt_version_id"])
            .single()
            .execute()
        )
        pv = pv_res.data
        if pv and pv.get("user_prompt_template"):
            user_prompt = _interpolate(
                pv["user_prompt_template"],
                comparison.get("variable_values") or {},
            )

    eval_model_id: str = comparison.get("eval_model_id") or settings.DEFAULT_EVAL_MODEL_ID
    org_id = comparison["organisation_id"]

    # Resolve judge model config
    mc_res = (
        private.from_("model_configurations")
        .select("model_id, provider, invocation_url")
        .eq("model_id", eval_model_id)
        .single()
        .execute()
    )
    judge_model = mc_res.data

    api_key: str | None = None
    ollama_base_url: str | None = None
    ollama_model: str | None = None

    if settings.OLLAMA_ENABLED:
        ollama_base_url = settings.OLLAMA_BASE_URL
        ollama_model = settings.OLLAMA_MODEL
    elif judge_model:
        api_key = await _resolve_byok_key(private, org_id, judge_model["provider"])

    from app.models.eval import EvalCriterion

    criteria_objs = [EvalCriterion(**c) for c in eval_criteria]

    # Use Ollama base URL when enabled, otherwise fall back to OpenRouter-compatible base
    judge_base_url = ollama_base_url or "https://openrouter.ai/api/v1"
    judge_model = (ollama_model or eval_model_id) if settings.OLLAMA_ENABLED else eval_model_id

    pae = await run_pae(
        criteria=criteria_objs,
        judge_base_url=judge_base_url,
        judge_model=judge_model,
        user_prompt=user_prompt,
        output_text=result["output_text"],
        judge_system_prompt=CRITERION_SYSTEM_PROMPT,
        api_key=api_key,
        reference_answer=reference_answer,
    )

    overall = (sum(s.score for s in pae.scores) / (len(pae.scores) * 5)) * 5 if pae.scores else 0.0

    scores_payload = {
        "criteria": [
            {"name": c.name, "score": c.score, "max": c.max, "reasoning": c.reasoning}
            for c in pae.scores
        ],
        "overall": overall,
        "eval_model_id": eval_model_id,
        "eval_latency_ms": pae.latency_ms,
        "eval_cost_usd": pae.cost_usd,
        "consensus_used": False,
    }

    private.from_("comparison_results").update(
        {"scores": scores_payload, "composite_score": overall / 5}
    ).eq("id", result_id).execute()

    if pae.input_tokens > 0:
        private.from_("eval_token_usage").insert(
            {
                "organisation_id": org_id,
                "comparison_id": comparison_id,
                "result_id": result_id,
                "model_id": eval_model_id,
                "input_tokens": pae.input_tokens,
                "output_tokens": pae.output_tokens,
                "cost_usd": pae.cost_usd,
            }
        ).execute()

    return {"result_id": result_id, "overall": overall, "consensus_used": False}
