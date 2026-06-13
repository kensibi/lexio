import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient, resolveApiKeyContext, resolveAuthContext } from "../_shared/auth.ts";

const VALID_EVENT_TYPES = new Set([
  "viewed", "previewed", "applied", "dismissed", "feedback_positive", "feedback_negative",
]);

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    let orgId: string;
    let userId: string | null = null;

    const apiKeyHeader = req.headers.get("x-api-key");
    if (apiKeyHeader) {
      const ctx = await resolveApiKeyContext(req);
      orgId = ctx.orgId;
    } else {
      const ctx = await resolveAuthContext(req);
      orgId = ctx.orgId;
      userId = ctx.userId;
    }

    const { suggestion_id, event_type } = await req.json();
    if (!suggestion_id) return errorResponse("suggestion_id required");
    if (!event_type || !VALID_EVENT_TYPES.has(event_type)) {
      return errorResponse(`event_type must be one of: ${[...VALID_EVENT_TYPES].join(", ")}`);
    }

    const db = serviceClient();
    const privateDb = db.schema("private" as never);

    // Verify suggestion belongs to this org
    // @ts-ignore
    const { data: suggestion } = await privateDb
      .from("prompt_suggestions")
      .select("id")
      .eq("id", suggestion_id)
      .eq("organisation_id", orgId)
      .single();

    if (!suggestion) return errorResponse("Suggestion not found", 404);

    // @ts-ignore
    await privateDb.from("suggestion_events").insert({
      suggestion_id,
      event_type,
      user_id: userId ?? null,
    });

    return jsonResponse({ ok: true });
  } catch (e) {
    console.error("[record-feedback]", (e as Error).message);
    return errorResponse((e as Error).message, 500);
  }
});
