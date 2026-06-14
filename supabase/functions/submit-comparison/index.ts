import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, resolveApiKeyContext, serviceClient } from "../_shared/auth.ts";
import { checkRateLimit } from "../_shared/rate-limit.ts";
import { publish } from "../_shared/qstash.ts";
import * as redis from "../_shared/redis.ts";
import { PLAN_DEFAULTS, Plan } from "../_shared/plan-defaults.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    let orgId: string, internalUserId: string | null = null, apiKeyId: string | null = null;
    const apiKeyHeader = req.headers.get("x-api-key");
    const authHeader = req.headers.get("Authorization") ?? "";

    if (apiKeyHeader || authHeader.startsWith("Bearer lx_")) {
      const kCtx = await resolveApiKeyContext(req);
      orgId = kCtx.orgId;
      apiKeyId = kCtx.apiKeyId;
      if (!kCtx.scopes.includes("write")) return errorResponse("API key missing write scope", 403);
    } else {
      const ctx = await resolveAuthContext(req);
      orgId = ctx.orgId;
      const db = serviceClient();
      const { data: u } = await db.schema("private" as never).from("users").select("id").eq("supabase_auth_id", ctx.userId).single();
      internalUserId = u?.id ?? null;
    }

    const { prompt_version_id, variable_values, model_ids, raw_prompt_text, eval_criteria, eval_model_id, idempotency_key } = await req.json();
    if (!model_ids?.length) return errorResponse("model_ids required");
    if (!prompt_version_id && !raw_prompt_text) return errorResponse("prompt_version_id or raw_prompt_text required");

    const rl = await checkRateLimit(orgId);
    if (!rl.allowed) return jsonResponse({ error: "Rate limit exceeded" }, 429, {
      "X-RateLimit-Limit": String(rl.limit),
      "X-RateLimit-Remaining": "0",
    });

    const e = redis.env();
    const db = serviceClient();

    if (idempotency_key) {
      const { data: existing } = await db
        .schema("private" as never)
        .from("comparisons")
        .select("id, status")
        .eq("organisation_id", orgId)
        .eq("idempotency_key", idempotency_key)
        .maybeSingle();
      if (existing) return jsonResponse({ comparison_id: existing.id, status: existing.status }, 200);
    }

    const { data: org } = await db
      .schema("private" as never)
      .from("organisations")
      .select("plan")
      .eq("id", orgId)
      .single();

    const concurrentKey = `lx:${e}:rl:${orgId}:concurrent`;
    const limit = PLAN_DEFAULTS[(org?.plan ?? "free") as Plan].concurrentComparisons;
    // Atomic check-and-increment via Lua — prevents race condition between read and write
    const luaResult = await redis.evalScript(
      `local cur = tonumber(redis.call('get', KEYS[1]) or 0)
       if cur >= tonumber(ARGV[1]) then return nil end
       local n = redis.call('incr', KEYS[1])
       redis.call('expire', KEYS[1], 300)
       return n`,
      [concurrentKey],
      [limit],
    ).catch(() => -1);
    if (luaResult === null) return errorResponse("Concurrent comparison limit reached", 429);

    const { data: comparison, error } = await db
      .schema("private" as never)
      .from("comparisons")
      .insert({
        organisation_id: orgId,
        created_by_user_id: internalUserId,
        created_by_api_key_id: apiKeyId,  // nullable — null for session auth
        prompt_version_id: prompt_version_id ?? null,
        raw_prompt_text: raw_prompt_text ?? null,
        variable_values: variable_values ?? {},
        model_ids,
        eval_criteria: eval_criteria ?? [],
        eval_model_id: eval_model_id ?? null,
        status: "pending",
        idempotency_key: idempotency_key ?? null,
      })
      .select("id")
      .single();

    if (error) return errorResponse(error.message, 500);

    // Counter already incremented atomically above — nothing more needed here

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
