import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
export { checkRateLimit, type RateLimitResult } from "../_shared/rate-limit.ts";
import { checkRateLimit } from "../_shared/rate-limit.ts";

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
