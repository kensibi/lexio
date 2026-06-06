import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import * as redis from "../_shared/redis.ts";
import { PLAN_DEFAULTS, Plan } from "../_shared/plan-defaults.ts";
import { verifyQStashSignature } from "../_shared/qstash.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();
  if (!verifyQStashSignature(req)) return errorResponse("Unauthorized", 401);

  try {
    const { org_id } = await req.json();
    if (!org_id) return errorResponse("Missing org_id");

    const db = serviceClient();
    const { data: org } = await db
      .schema("private" as never)
      .from("organisations")
      .select("plan, monthly_token_limit, platform_invocations_per_month, rate_limit_overrides(api_requests_per_minute, monthly_token_limit)")
      .eq("id", org_id)
      .single();

    const plan = (org?.plan ?? "free") as Plan;
    const defaults = PLAN_DEFAULTS[plan];
    const override = org?.rate_limit_overrides as Record<string, number> | null;

    const limits = {
      plan,
      apiRequestsPerMinute: override?.api_requests_per_minute ?? defaults.apiRequestsPerMinute,
      apiRequestsPerDay: defaults.apiRequestsPerDay,
      monthlyTokenLimit: override?.monthly_token_limit ?? org?.monthly_token_limit ?? defaults.monthlyTokenLimit,
      concurrentComparisons: defaults.concurrentComparisons,
      platformInvocationsPerMonth: org?.platform_invocations_per_month ?? defaults.platformInvocationsPerMonth,
    };

    const e = redis.env();
    const jitteredTtl = 300 + Math.floor(Math.random() * 60) - 30;
    await redis.set(`lx:${e}:limits:${org_id}`, JSON.stringify(limits), jitteredTtl);

    return jsonResponse({ refreshed: true, org_id });
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
