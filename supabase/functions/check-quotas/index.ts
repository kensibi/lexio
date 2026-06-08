import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveApiKeyContext, serviceClient } from "../_shared/auth.ts";
import { checkRateLimit } from "../validate-request/index.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const { orgId } = await resolveApiKeyContext(req);
    const db = serviceClient();

    const [{ data: org }, rl] = await Promise.all([
      db
        .schema("private" as never)
        .from("organisations")
        .select("plan, monthly_token_limit")
        .eq("id", orgId)
        .single(),
      checkRateLimit(orgId),
    ]);

    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const { data: usage } = await db
      .schema("private" as never)
      .from("token_usage")
      .select("input_tokens, output_tokens")
      .eq("organisation_id", orgId)
      .gte("created_at", monthStart.toISOString());

    const tokensUsed = (usage ?? []).reduce(
      (sum, r) => sum + (r.input_tokens ?? 0) + (r.output_tokens ?? 0),
      0,
    );

    const monthlyLimit = org?.monthly_token_limit ?? 0;

    return jsonResponse({
      plan: org?.plan ?? "free",
      tokens_used_this_month: tokensUsed,
      monthly_token_limit: monthlyLimit,
      tokens_remaining: Math.max(0, monthlyLimit - tokensUsed),
      requests_remaining_this_minute: rl.remaining,
      request_limit_per_minute: rl.limit,
      reset_at: new Date(Date.now() + rl.resetIn * 1000).toISOString(),
    });
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
