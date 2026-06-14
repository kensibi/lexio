import { serviceClient } from "./auth.ts";
import * as redis from "./redis.ts";
import { PLAN_DEFAULTS, Plan } from "./plan-defaults.ts";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetIn: number;
}

export async function checkRateLimit(orgId: string): Promise<RateLimitResult> {
  const e = redis.env();
  const nowMin = Math.floor(Date.now() / 60_000);
  const counterKey = `lx:${e}:rl:${orgId}:min:${nowMin}`;
  const limitsKey = `lx:${e}:limits:${orgId}`;

  let limits: { apiRequestsPerMinute: number } | null = null;
  try {
    const cached = await redis.get(limitsKey);
    if (cached) limits = JSON.parse(cached);
  } catch { /* fail open */ }

  if (!limits) {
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

  let count = limits.apiRequestsPerMinute + 1;
  try {
    count = await redis.incr(counterKey);
    if (count === 1) await redis.expire(counterKey, 90);
  } catch {
    count = 0;
  }

  const limit = limits.apiRequestsPerMinute;
  const allowed = count <= limit;
  return { allowed, remaining: Math.max(0, limit - count), limit, resetIn: 60 - (Date.now() / 1000 % 60) };
}
