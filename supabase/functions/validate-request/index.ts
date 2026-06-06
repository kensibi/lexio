import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import * as redis from "../_shared/redis.ts";
import { PLAN_DEFAULTS, Plan } from "../_shared/plan-defaults.ts";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetIn: number; // seconds
}

// Exported for use by other functions without HTTP overhead
export async function checkRateLimit(orgId: string): Promise<RateLimitResult> {
  const e = redis.env();
  const nowMin = Math.floor(Date.now() / 60_000);
  const counterKey = `lx:${e}:rl:${orgId}:min:${nowMin}`;
  const limitsKey = `lx:${e}:limits:${orgId}`;

  let limits: { apiRequestsPerMinute: number } | null = null;
  try {
    const cached = await redis.get(limitsKey);
    if (cached) limits = JSON.parse(cached);
  } catch {
    // fail open on Redis error
  }

  if (!limits) {
    // Refresh from DB
    const db = serviceClient();
    const { data: org } = await db
      .schema("private" as never)
      .from("organisations")
      .select("plan, rate_limit_overrides(api_requests_per_minute)")
      .eq("id", orgId)
      .single();

    const plan = (org?.plan ?? "free") as Plan;
    const override = (org?.rate_limit_overrides as { api_requests_per_minute?: number } | null);
    limits = {
      apiRequestsPerMinute: override?.api_requests_per_minute ?? PLAN_DEFAULTS[plan].apiRequestsPerMinute,
    };

    const jitteredTtl = 300 + Math.floor(Math.random() * 60) - 30;
    try {
      await redis.set(limitsKey, JSON.stringify(limits), jitteredTtl);
    } catch { /* non-fatal */ }
  }

  let count = limits.apiRequestsPerMinute + 1; // default to over-limit if Redis fails
  try {
    count = await redis.incr(counterKey);
    if (count === 1) await redis.expire(counterKey, 90); // 90s TTL for 1-min window
  } catch {
    // fail open
    count = 0;
  }

  const limit = limits.apiRequestsPerMinute;
  const allowed = count <= limit;
  return { allowed, remaining: Math.max(0, limit - count), limit, resetIn: 60 - (Date.now() / 1000 % 60) };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const { org_id } = await req.json();
    if (!org_id) return errorResponse("Missing org_id");

    const result = await checkRateLimit(org_id);

    const headers = {
      "X-RateLimit-Limit": String(result.limit),
      "X-RateLimit-Remaining": String(result.remaining),
      "X-RateLimit-Reset": String(Math.ceil(result.resetIn)),
    };

    if (!result.allowed) {
      return jsonResponse({ error: "Rate limit exceeded" }, 429, headers);
    }

    return jsonResponse({ allowed: true, ...result }, 200, headers);
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
