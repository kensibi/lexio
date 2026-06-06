import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveApiKeyContext, serviceClient } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const { orgId, apiKeyId } = await resolveApiKeyContext(req);
    const url = new URL(req.url);
    const slug = url.searchParams.get("slug");
    const label = url.searchParams.get("label") ?? "stable";

    if (!slug) return errorResponse("slug query parameter required");

    const db = serviceClient();

    // Resolve prompt version
    const query = db
      .schema("private" as never)
      .from("prompt_versions")
      .select("id, version_number, template, variable_schema, label, is_stable, prompts!inner(id, slug, organisation_id)")
      .eq("prompts.organisation_id", orgId)
      .eq("prompts.slug", slug);

    const { data: version } = label === "stable"
      ? await query.eq("is_stable", true).single()
      : await query.eq("label", label).single();

    if (!version) return errorResponse("Prompt version not found", 404);

    const prompt = version.prompts as { id: string; slug: string };

    // Audit log — no token tracking here
    await db.schema("private" as never).from("sdk_fetch_log").insert({
      organisation_id: orgId,
      api_key_id: apiKeyId,
      prompt_version_id: version.id,
    }).then(() => {}, () => { /* non-fatal */ });

    return jsonResponse(
      {
        prompt_id: prompt.id,
        slug: prompt.slug,
        version_id: version.id,
        version_number: version.version_number,
        label: version.label,
        template: version.template,
        variable_schema: version.variable_schema,
      },
      200,
      { "Cache-Control": "private, max-age=60" },
    );
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
