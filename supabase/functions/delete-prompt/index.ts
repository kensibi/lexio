import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, serviceClient } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const ctx = await resolveAuthContext(req);
    if (!["owner", "admin"].includes(ctx.role)) {
      return errorResponse("Insufficient permissions", 403);
    }

    const body = await req.json().catch(() => ({}));
    const promptId = body.prompt_id as string | undefined;
    const slug = body.slug as string | undefined;
    if (!promptId && !slug) return errorResponse("prompt_id or slug required");

    const db = serviceClient();
    let query = db
      .schema("private" as never)
      .from("prompts")
      .update({ deleted_at: new Date().toISOString() })
      .eq("organisation_id", ctx.orgId)
      .is("deleted_at", null);

    query = promptId ? query.eq("id", promptId) : query.eq("slug", slug!);

    const { data, error } = await query.select("id").maybeSingle();
    if (error) return errorResponse(error.message, 500);
    if (!data) return errorResponse("Prompt not found", 404);

    return jsonResponse({ id: data.id, deleted: true });
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
