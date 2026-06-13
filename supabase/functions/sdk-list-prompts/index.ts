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
    const tagsParam = url.searchParams.get("tags");
    const page = Math.max(1, parseInt(url.searchParams.get("page") ?? "1", 10));
    const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get("page_size") ?? "20", 10)));
    const tags = tagsParam ? tagsParam.split(",").map((t) => t.trim()).filter(Boolean) : null;

    const db = serviceClient();
    const offset = (page - 1) * pageSize;

    let query = db
      .schema("private" as never)
      .from("prompts")
      .select(
        `id, slug, name, description, tags, created_at,
         prompt_versions!inner(id, version_number, label, is_stable)`,
        { count: "exact" },
      )
      .eq("organisation_id", orgId)
      .eq("prompt_versions.is_stable", true)
      .order("created_at", { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (tags && tags.length > 0) {
      query = query.contains("tags", tags);
    }

    const { data, error, count } = await query;
    if (error) return errorResponse(error.message, 500);

    const prompts = (data ?? []).map((p: Record<string, unknown>) => {
      const versions = Array.isArray(p.prompt_versions) ? p.prompt_versions : [p.prompt_versions];
      const latest = versions[0] ?? null;
      return {
        id: p.id,
        slug: p.slug,
        name: p.name,
        description: p.description,
        tags: p.tags,
        latest_version: latest
          ? { id: latest.id, version_number: latest.version_number, label: latest.label }
          : null,
        created_at: p.created_at,
      };
    });

    return jsonResponse({ prompts, total: count ?? 0, page, page_size: pageSize });
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
