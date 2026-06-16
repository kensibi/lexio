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
            "organisation_id, eval_criteria, prompt_version_id, "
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

    org_id = comparison["organisation_id"]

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
            private.from_("prompt_versions_with_template")
            .select("template_text")
            .eq("id", comparison["prompt_version_id"])
            .single()
            .execute()
        )
        pv = pv_res.data
        if pv and pv.get("template_text"):
            user_prompt = _interpolate(
                pv["template_text"],
                comparison.get("variable_values") or {},
            )

    from app.models.eval import EvalCriterion

    criteria_objs = [EvalCriterion(**c) for c in eval_criteria]

    judge_base_url = settings.DEEPSEEK_BASE_URL
    judge_model = settings.DEEPEVAL_JUDGE_MODEL
    api_key = settings.DEEPSEEK_API_KEY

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
        "eval_model_id": judge_model,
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
                "model_id": judge_model,
                "input_tokens": pae.input_tokens,
                "output_tokens": pae.output_tokens,
                "cost_usd": pae.cost_usd,
            }
        ).execute()

    return {"result_id": result_id, "overall": overall, "consensus_used": False}
