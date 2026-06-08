import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveApiKeyContext, serviceClient } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const { orgId } = await resolveApiKeyContext(req);
    const url = new URL(req.url);

    const tags = url.searchParams.getAll("tags");
    const limit = Math.min(parseInt(url.searchParams.get("limit") ?? "50", 10), 100);
    const offset = parseInt(url.searchParams.get("offset") ?? "0", 10);

    const db = serviceClient();

    let query = db
      .schema("private" as never)
      .from("prompts")
      .select("id, slug, name, description, tags, created_at")
      .eq("organisation_id", orgId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (tags.length > 0) {
      query = (query as ReturnType<typeof query.overlaps>).overlaps("tags", tags);
    }

    const { data, error } = await query;
    if (error) return errorResponse(error.message, 500);

    return jsonResponse({ prompts: data ?? [], limit, offset });
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
