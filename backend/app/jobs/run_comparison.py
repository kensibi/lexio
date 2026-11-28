"""ARQ job: run_comparison — port of supabase/functions/run-comparison."""
from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any

import httpx
from supabase import create_client

from app.config import get_settings


def _supabase():
    s = get_settings()
    return create_client(s.SUPABASE_URL, s.SUPABASE_SERVICE_ROLE_KEY)


async def _resolve_byok_key(org_id: str, provider: str) -> str | None:
    """Return decrypted BYOK API key for this org+provider, or None."""
    db = _supabase()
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


def _interpolate(template: str, variables: dict[str, Any]) -> str:
    for k, v in variables.items():
        template = template.replace("{{" + k + "}}", str(v))
    return template


async def _invoke_model(
    model_config: dict,
    api_key: str,
    system_prompt: str | None,
    user_prompt: str,
    max_tokens: int = 2048,
    temperature: float = 0.7,
) -> dict[str, Any]:
    import json as _json

    request_format = model_config.get("request_format") or "openai_chat"
    model_id = model_config["model_id"]
    invocation_url = model_config["invocation_url"]

    if request_format == "anthropic_messages":
        messages = [{"role": "user", "content": user_prompt}]
        body: dict[str, Any] = {
            "model": model_id,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
        }
        if system_prompt:
            body["system"] = system_prompt
    elif request_format == "google_generate":
        parts: list[dict] = []
        if system_prompt:
            parts.append({"text": f"System: {system_prompt}\n\n"})
        parts.append({"text": user_prompt})
        body = {
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": {"maxOutputTokens": max_tokens, "temperature": temperature},
        }
    else:  # openai_chat (default)
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": user_prompt})
        body = {
            "model": model_id,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
        }

    # Build auth header
    auth_header_name = model_config.get("auth_header_name") or "Authorization"
    prefix = model_config.get("auth_header_prefix") or ""
    auth_value = f"{prefix} {api_key}".strip() if api_key else ""
    headers: dict[str, str] = {auth_header_name: auth_value, "Content-Type": "application/json"}

    # Merge extra headers
    extra_headers = model_config.get("extra_headers") or {}
    if isinstance(extra_headers, str):
        extra_headers = _json.loads(extra_headers)
    headers.update(extra_headers)

    # Merge extra body fields
    extra_body = model_config.get("extra_body_fields") or {}
    if isinstance(extra_body, str):
        extra_body = _json.loads(extra_body)
    body.update(extra_body)

    start = time.monotonic()
    async with httpx.AsyncClient(timeout=120) as client:
        resp = await client.post(invocation_url, json=body, headers=headers)
        if not resp.is_success:
            import logging
            logging.error(f"[_invoke_model] {model_id} HTTP {resp.status_code}: {resp.text[:500]}")
        resp.raise_for_status()
    latency_ms = int((time.monotonic() - start) * 1000)
    data = resp.json()

    if request_format == "anthropic_messages":
        output_text = data["content"][0]["text"]
        input_tokens = data["usage"]["input_tokens"]
        output_tokens = data["usage"]["output_tokens"]
    elif request_format == "google_generate":
        output_text = data["candidates"][0]["content"]["parts"][0]["text"]
        input_tokens = data["usageMetadata"].get("promptTokenCount", 0)
        output_tokens = data["usageMetadata"].get("candidatesTokenCount", 0)
    else:  # openai_chat or unknown
        output_text = data["choices"][0]["message"]["content"]
        input_tokens = data.get("usage", {}).get("prompt_tokens", 0)
        output_tokens = data.get("usage", {}).get("completion_tokens", 0)

    return {
        "output_text": output_text,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "latency_ms": latency_ms,
    }


def _existing_result(private, comparison_id: str, model_id: str) -> dict | None:
    try:
        res = (
            private.from_("comparison_results")
            .select("id, model_id, error_message, scores")
            .eq("comparison_id", comparison_id)
            .eq("model_id", model_id)
            .limit(1)
            .execute()
        )
    except Exception:
        return None
    rows = res.data or []
    return rows[0] if rows else None


async def _enqueue_scoring_if_unscored(ctx: dict, comparison: dict, row: dict) -> None:
    """Resume path: a crash between the result insert and the score enqueue loses the enqueue."""
    if not (comparison.get("eval_criteria") and ctx.get("redis") and row.get("id")):
        return
    if (row.get("scores") or {}).get("eval_model_id"):
        return
    await ctx["redis"].enqueue_job("score_outputs", result_id=row["id"], comparison_id=comparison["id"])


async def run_comparison(ctx: dict, comparison_id: str, result_ids: list | None = None) -> dict:
    """Fetch a comparison, invoke each model, write results, enqueue scoring."""
    import traceback
    delivery = ctx.get("delivery")  # set only by the Vercel queue consumer (at-least-once delivery)
    try:
        return await _run_comparison_inner(ctx, comparison_id)
    except Exception as exc:
        if delivery and delivery.get("count", 1) < delivery.get("max", 1):
            # Vercel path: transient error before the final delivery -> propagate so the
            # consumer raises RetryAfter. Status stays `running`; the redelivery resumes.
            print(f"[run_comparison] transient error for {comparison_id} (delivery {delivery.get('count')}): {exc!r}")
            raise
        print(f"[run_comparison] unhandled exception for {comparison_id}: {exc}\n{traceback.format_exc()}")
        try:
            _supabase().schema("private").from_("comparisons").update(
                {"status": "failed", "completed_at": datetime.now(timezone.utc).isoformat()}
            ).eq("id", comparison_id).execute()
        except Exception:
            pass
        return {"comparison_id": comparison_id, "status": "failed", "error": str(exc)}


async def _run_comparison_inner(ctx: dict, comparison_id: str) -> dict:
    settings = get_settings()
    db = _supabase()
    private = db.schema("private")

    # Load comparison
    cmp_res = (
        private.from_("comparisons")
        .select(
            "id, organisation_id, model_ids, raw_prompt_text, variable_values, "
            "prompt_version_id, status, eval_criteria"
        )
        .eq("id", comparison_id)
        .single()
        .execute()
    )
    comparison = cmp_res.data
    if not comparison:
        return {"error": "comparison not found"}

    # Idempotency under at-least-once delivery: statuses are pending|running|complete|failed.
    if comparison["status"] in ("complete", "failed"):
        return {"comparison_id": comparison_id, "status": comparison["status"]}

    delivery = ctx.get("delivery")  # Vercel queue only; None on ARQ/cron/internal paths
    if delivery:
        # Claim rule (no lease column needed): `pending` is claimed atomically via a conditional
        # UPDATE (only the row-updating delivery proceeds). A `running` row means another delivery
        # started it: on the first delivery (count == 1) that is a concurrent duplicate -> skip;
        # on any redelivery (count > 1) the previous attempt crashed, timed out or asked for a
        # retry, so resume. A resumed overlap is made safe by insert-conflict reconciliation below.
        if comparison["status"] == "pending":
            claim = (
                private.from_("comparisons").update({"status": "running"})
                .eq("id", comparison_id).eq("status", "pending").execute()
            )
            if not claim.data and delivery.get("count", 1) <= 1:
                return {"comparison_id": comparison_id, "status": "skipped", "reason": "duplicate delivery"}
        elif delivery.get("count", 1) <= 1:
            return {"comparison_id": comparison_id, "status": "skipped", "reason": "duplicate delivery"}
    else:
        private.from_("comparisons").update({"status": "running"}).eq("id", comparison_id).execute()

    # A redelivery after a crash/timeout resumes: models that already have a result row
    # (success or recorded error) are not invoked or inserted again.
    prior_res = (
        private.from_("comparison_results")
        .select("id, model_id, error_message, scores" if delivery else "model_id, error_message")
        .eq("comparison_id", comparison_id)
        .execute()
    )
    prior = {r["model_id"]: r for r in (prior_res.data or [])}

    # Resolve prompt text
    system_prompt: str | None = None
    user_prompt: str = comparison.get("raw_prompt_text") or ""
    prompt_version_id: str | None = comparison.get("prompt_version_id")

    if prompt_version_id:
        pv_res = (
            private.from_("prompt_versions_with_template")
            .select("system_prompt, template_text")
            .eq("id", prompt_version_id)
            .single()
            .execute()
        )
        pv = pv_res.data
        if pv:
            system_prompt = pv.get("system_prompt")
            user_prompt = _interpolate(
                pv.get("template_text") or "",
                comparison.get("variable_values") or {},
            )

    # Load model configs
    mc_res = (
        private.from_("model_configurations")
        .select("model_id, provider, invocation_url, input_cost_per_1k, output_cost_per_1k, request_format, auth_header_name, auth_header_prefix, extra_headers, extra_body_fields")
        .eq("is_active", True)
        .in_("model_id", comparison["model_ids"])
        .execute()
    )
    models = {m["model_id"]: m for m in (mc_res.data or [])}

    results = []
    for model_id in comparison["model_ids"]:
        model = models.get(model_id)
        if not model:
            continue
        if model_id in prior:
            ok = not prior[model_id].get("error_message")
            results.append({"model_id": model_id, "status": "success" if ok else "failed", "resumed": True})
            if delivery and ok:
                await _enqueue_scoring_if_unscored(ctx, comparison, prior[model_id])
            continue
        api_key = await _resolve_byok_key(comparison["organisation_id"], model["provider"]) or ""
        import sys
        print(f"[run_comparison] invoking model={model_id} provider={model['provider']} has_key={bool(api_key)} prompt_len={len(user_prompt)}", flush=True)
        sys.stdout.flush()
        try:
            invoke_res = await _invoke_model(model, api_key, system_prompt, user_prompt)
            cost_usd = (
                invoke_res["input_tokens"] * model.get("input_cost_per_1k", 0) / 1000
                + invoke_res["output_tokens"] * model.get("output_cost_per_1k", 0) / 1000
            )
            row = {
                "comparison_id": comparison_id,
                "model_id": model_id,
                "output_text": invoke_res["output_text"],
                "input_tokens": invoke_res["input_tokens"],
                "output_tokens": invoke_res["output_tokens"],
                "latency_ms": invoke_res["latency_ms"],
                "cost_usd": cost_usd,
                "invocation_source": "byok",
            }
            try:
                insert_res = private.from_("comparison_results").insert(row).select("id").execute()
            except Exception:
                existing = _existing_result(private, comparison_id, model_id) if delivery else None
                if not existing:
                    raise
                # Unique-constraint conflict: an overlapping delivery already stored this model's
                # result. Reconcile with it instead of recording a failure.
                results.append({
                    "model_id": model_id,
                    "status": "failed" if existing.get("error_message") else "success",
                    "resumed": True,
                })
                continue
            result_id = (insert_res.data or [{}])[0].get("id")
            results.append({"model_id": model_id, "result_id": result_id, "status": "success"})

            # Enqueue scoring
            if result_id and ctx.get("redis"):
                await ctx["redis"].enqueue_job(
                    "score_outputs",
                    result_id=result_id,
                    comparison_id=comparison_id,
                )
        except Exception as exc:
            import traceback, logging
            logging.error(f"[run_comparison] model={model_id} failed: {exc}\n{traceback.format_exc()}")
            if isinstance(exc, httpx.HTTPStatusError):
                status_code = exc.response.status_code
                body = exc.response.text.lower()
                if status_code == 401:
                    friendly_msg = "Invalid API key — check your provider key in Settings → Provider Keys."
                elif status_code == 429:
                    friendly_msg = "Rate limit exceeded for this provider. Try again later."
                elif status_code == 402 or "insufficient" in body:
                    friendly_msg = "Insufficient credits for this provider account."
                else:
                    friendly_msg = f"Model invocation failed: {str(exc)}"
            else:
                friendly_msg = f"Model invocation failed: {str(exc)}"
            try:
                private.from_("comparison_results").insert({
                    "comparison_id": comparison_id,
                    "model_id": model_id,
                    "error_message": friendly_msg,
                    "output_text": "",
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "latency_ms": 0,
                    "cost_usd": 0,
                }).execute()
            except Exception:
                existing = _existing_result(private, comparison_id, model_id) if delivery else None
                if existing and not existing.get("error_message"):
                    # Another delivery already stored a successful result: do not count a failure.
                    results.append({"model_id": model_id, "status": "success", "resumed": True})
                    continue
            results.append({"model_id": model_id, "status": "failed", "error": friendly_msg})

    any_ok = any(r["status"] == "success" for r in results)
    final_status = "complete" if any_ok else "failed"
    upd = private.from_("comparisons").update(
        {"status": final_status, "completed_at": datetime.now(timezone.utc).isoformat()}
    ).eq("id", comparison_id)
    if delivery:
        upd = upd.neq("status", "complete")  # never downgrade a comparison another delivery completed
    upd.execute()

    return {"comparison_id": comparison_id, "status": final_status, "results": results}
