import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, resolveApiKeyContext, serviceClient } from "../_shared/auth.ts";
import { checkRateLimit } from "../validate-request/index.ts";
import { publish } from "../_shared/qstash.ts";
import * as redis from "../_shared/redis.ts";
import { PLAN_DEFAULTS, Plan } from "../_shared/plan-defaults.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    // Accept both session JWT and API key auth
    let orgId: string, userId: string | null = null, apiKeyId: string | null = null;
    const authHeader = req.headers.get("Authorization") ?? "";
    const apiKeyHeader = req.headers.get("x-api-key");

    if (apiKeyHeader || authHeader.startsWith("Bearer lx_")) {
      const kCtx = await resolveApiKeyContext(req);
      orgId = kCtx.orgId;
      apiKeyId = kCtx.apiKeyId;
      if (!kCtx.scopes.includes("write")) return errorResponse("API key missing write scope", 403);
    } else {
      const ctx = await resolveAuthContext(req);
      orgId = ctx.orgId;
      userId = ctx.userId;
    }

    const { prompt_version_id, variable_values, model_ids, raw_prompt_text } = await req.json();
    if (!model_ids?.length) return errorResponse("model_ids required");
    if (!prompt_version_id && !raw_prompt_text) return errorResponse("prompt_version_id or raw_prompt_text required");

    // Rate limit check
    const rl = await checkRateLimit(orgId);
    if (!rl.allowed) return jsonResponse({ error: "Rate limit exceeded" }, 429, {
      "X-RateLimit-Limit": String(rl.limit),
      "X-RateLimit-Remaining": "0",
    });

    // Concurrent comparison check via Redis
    const e = redis.env();
    const concurrentKey = `lx:${e}:rl:${orgId}:concurrent`;
    const db = serviceClient();

    const { data: org } = await db
      .schema("private" as never)
      .from("organisations")
      .select("plan")
      .eq("id", orgId)
      .single();

    const limit = PLAN_DEFAULTS[(org?.plan ?? "free") as Plan].concurrentComparisons;
    let current = 0;
    try {
      const val = await redis.get(concurrentKey);
      current = parseInt(val ?? "0");
    } catch { /* fail open */ }

    if (current >= limit) return errorResponse("Concurrent comparison limit reached", 429);

    // Resolve user's internal id if session auth
    let internalUserId: string | null = null;
    if (userId) {
      const { data: u } = await db.schema("private" as never).from("users").select("id").eq("supabase_auth_id", userId).single();
      internalUserId = u?.id ?? null;
    }

    const { data: comparison, error } = await db
      .schema("private" as never)
      .from("comparisons")
      .insert({
        organisation_id: orgId,
        created_by_user_id: internalUserId,
        created_by_api_key_id: apiKeyId,
        prompt_version_id: prompt_version_id ?? null,
        raw_prompt_text: raw_prompt_text ?? null,
        variable_values: variable_values ?? {},
        status: "pending",
      })
      .select("id")
      .single();

    if (error) return errorResponse(error.message, 500);

    await publish("run-comparison", {
      comparison_id: comparison.id,
      org_id: orgId,
      model_ids,
    }, { deduplicationId: comparison.id });

    return jsonResponse({ comparison_id: comparison.id, status: "pending" }, 202);
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
