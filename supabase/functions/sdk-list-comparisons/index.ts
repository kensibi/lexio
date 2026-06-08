import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveApiKeyContext, serviceClient } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const { orgId } = await resolveApiKeyContext(req);
    const url = new URL(req.url);

    const promptSlug = url.searchParams.get("prompt_slug");
    const limit = Math.min(parseInt(url.searchParams.get("limit") ?? "20", 10), 100);

    const db = serviceClient();

    let promptVersionIds: string[] | null = null;
    if (promptSlug) {
      const { data: versions } = await db
        .schema("private" as never)
        .from("prompt_versions")
        .select("id, prompts!inner(slug, organisation_id)")
        .eq("prompts.organisation_id", orgId)
        .eq("prompts.slug", promptSlug);

      promptVersionIds = (versions ?? []).map((v) => v.id);
      if (promptVersionIds.length === 0) {
        return jsonResponse({ comparisons: [] });
      }
    }

    let query = db
      .schema("private" as never)
      .from("comparisons")
      .select(
        "id, status, model_ids, prompt_version_id, created_at, completed_at, comparison_results(model_id, output_text, composite_score, latency_ms, cost_usd)",
      )
      .eq("organisation_id", orgId)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (promptVersionIds) {
      query = query.in("prompt_version_id", promptVersionIds);
    }

    const { data, error } = await query;
    if (error) return errorResponse(error.message, 500);

    return jsonResponse({ comparisons: data ?? [] });
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
