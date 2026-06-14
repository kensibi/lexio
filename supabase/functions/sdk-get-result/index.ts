import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, resolveApiKeyContext, serviceClient } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    // ── Auth ─────────────────────────────────────────────────────────────────
    let orgId: string;
    const apiKeyHeader = req.headers.get("x-api-key");
    const authHeader = req.headers.get("Authorization") ?? "";

    if (apiKeyHeader || authHeader.startsWith("Bearer lx_")) {
      const kCtx = await resolveApiKeyContext(req);
      orgId = kCtx.orgId;
    } else {
      const ctx = await resolveAuthContext(req);
      orgId = ctx.orgId;
    }

    // run_id comes from query param (GET) or body (POST)
    let runId: string | null = null;
    if (req.method === "GET") {
      runId = new URL(req.url).searchParams.get("run_id");
    } else {
      const body = await req.json().catch(() => ({}));
      runId = body.run_id ?? null;
    }

    if (!runId) return errorResponse("run_id required");

    const db = serviceClient();
    const privateDb = db.schema("private" as never);

    // ── Load comparison (org-scoped) ─────────────────────────────────────────
    // @ts-ignore
    const { data: comparison, error: cmpErr } = await privateDb
      .from("comparisons")
      .select("id, organisation_id, status, model_ids, created_at, completed_at")
      .eq("id", runId)
      .eq("organisation_id", orgId)
      .single();

    if (cmpErr || !comparison) return errorResponse("Run not found", 404);

    // Return queued/running status without results if not yet complete
    if (comparison.status === "pending" || comparison.status === "running") {
      return jsonResponse({ run_id: runId, status: comparison.status, results: [] });
    }

    // ── Load results ─────────────────────────────────────────────────────────
    // @ts-ignore
    const { data: results } = await privateDb
      .from("comparison_results")
      .select(
        "model_id, output_text, input_tokens, output_tokens, cost_usd, latency_ms, scores, composite_score, error_message, invocation_source",
      )
      .eq("comparison_id", runId)
      .order("model_id");

    const shaped = (results ?? []).map((r: {
      model_id: string;
      output_text: string;
      input_tokens: number;
      output_tokens: number;
      cost_usd: number;
      latency_ms: number;
      scores: Record<string, unknown> | null;
      composite_score: number | null;
      error_message: string | null;
      invocation_source: string;
    }) => ({
      model_id: r.model_id,
      output: r.output_text,
      input_tokens: r.input_tokens,
      output_tokens: r.output_tokens,
      total_tokens: r.input_tokens + r.output_tokens,
      estimated_cost_usd: Number(r.cost_usd),
      latency_ms: r.latency_ms,
      evaluator_score: r.composite_score !== null
        ? {
            composite_score: Number(r.composite_score),
            component_scores: r.scores ?? {},
          }
        : null,
      error_message: r.error_message,
      invocation_source: r.invocation_source,
    }));

    return jsonResponse({
      run_id: runId,
      status: comparison.status,
      created_at: comparison.created_at,
      completed_at: comparison.completed_at,
      results: shaped,
    });
  } catch (err) {
    console.error("[sdk-get-result]", (err as Error).message);
    return errorResponse((err as Error).message, 500);
  }
});
