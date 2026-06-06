import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { verifyQStashSignature } from "../_shared/qstash.ts";
import * as redis from "../_shared/redis.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();
  if (!verifyQStashSignature(req)) return errorResponse("Unauthorized", 401);

  try {
    const { org_id } = await req.json();
    if (!org_id) return errorResponse("org_id required");

    const e = redis.env();
    await redis.del(`lx:${e}:limits:${org_id}`);

    return jsonResponse({ busted: true, org_id });
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
