import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveApiKeyContext, resolveAuthContext, serviceClient } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    let orgId: string;
    const apiKey = req.headers.get("x-api-key");

    if (apiKey) {
      ({ orgId } = await resolveApiKeyContext(req));
    } else {
      ({ orgId } = await resolveAuthContext(req));
    }

    const url = new URL(req.url);
    const promptSlug = url.searchParams.get("prompt_slug");
    const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get("limit") ?? "20", 10)));

    const db = serviceClient();


    let query = db
      .schema("private" as never)
      .from("comparisons")
      .select(
        `id, status, model_ids, created_at, completed_at,
         prompt_version_id,
         prompt_versions!comparisons_prompt_version_id_fkey(prompts(slug))`,
        { count: "exact" },
      )
      .eq("organisation_id", orgId)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (promptSlug) {
      query = query.eq("prompt_versions.prompts.slug", promptSlug);
    }

    const { data, error, count } = await query;
    if (error) return errorResponse(error.message, 500);

    const comparisons = (data ?? []).map((c: Record<string, unknown>) => {
      const pv = c.prompt_versions as Record<string, unknown> | null;
      const prompt = pv?.prompts as Record<string, unknown> | null;
      return {
        id: c.id,
        status: c.status,
        model_ids: c.model_ids,
        created_at: c.created_at,
        completed_at: c.completed_at,
        prompt_slug: prompt?.slug ?? null,
      };
    });

    return jsonResponse({ comparisons, total: count ?? 0 });
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
