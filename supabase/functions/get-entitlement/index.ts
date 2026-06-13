import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient, resolveApiKeyContext, resolveAuthContext } from "../_shared/auth.ts";
import { PLAN_DEFAULTS, Plan } from "../_shared/plan-defaults.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  let orgId: string;
  try {
    if (req.headers.get("x-api-key")) {
      ({ orgId } = await resolveApiKeyContext(req));
    } else {
      ({ orgId } = await resolveAuthContext(req));
    }
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }

  try {
    const db = serviceClient();

    const { data: org, error: orgErr } = await db
      .schema("private" as never)
      .from("organisations")
      .select("plan, byok_enabled")
      .eq("id", orgId)
      .single();

    if (orgErr || !org) return errorResponse("Organisation not found", 404);

    const plan = (org.plan ?? "free") as Plan;
    const limits = PLAN_DEFAULTS[plan] ?? PLAN_DEFAULTS.free;

    const now = new Date();
    const resetAt = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();

    return jsonResponse({
      org_id: orgId,
      plan,
      byok_enabled: org.byok_enabled ?? false,
      concurrent_comparisons_allowed: limits.concurrentComparisons,
      eval_included: true,
      reset_at: resetAt,
    });
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
