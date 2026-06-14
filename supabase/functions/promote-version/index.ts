import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, serviceClient } from "../_shared/auth.ts";
import * as redis from "../_shared/redis.ts";
import { publish } from "../_shared/qstash.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const ctx = await resolveAuthContext(req);
    if (!["owner", "admin"].includes(ctx.role)) return errorResponse("Insufficient permissions", 403);

    const { prompt_version_id } = await req.json();
    if (!prompt_version_id) return errorResponse("prompt_version_id is required");

    const db = serviceClient();

    // Verify ownership via prompt
    const { data: pv } = await db
      .schema("private" as never)
      .from("prompt_versions")
      .select("id, prompt_id, prompts!inner(organisation_id)")
      .eq("id", prompt_version_id)
      .single();

    if (!pv || (pv.prompts as { organisation_id: string }).organisation_id !== ctx.orgId) {
      return errorResponse("Prompt version not found", 404);
    }

    // Atomic promotion: clear existing stable, set new stable
    const { error } = await db.rpc("promote_prompt_version_atomic", {
      p_prompt_id: pv.prompt_id,
      p_version_id: prompt_version_id,
    });

    if (error) return errorResponse(error.message, 500);

    // Invalidate any cached version references (non-fatal if Redis unavailable)
    const e = redis.env();
    await redis.del(`lx:${e}:pv:stable:${pv.prompt_id}`).catch(() => {});

    // Queue webhooks for version.promoted event
    await publish("deliver-webhook", {
      org_id: ctx.orgId,
      event_type: "version.promoted",
      payload: { prompt_id: pv.prompt_id, prompt_version_id },
    }).catch(() => { /* non-fatal */ });

    return jsonResponse({ promoted: true, prompt_version_id });
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
