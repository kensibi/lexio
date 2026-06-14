import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveApiKeyContext, serviceClient } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const { orgId, apiKeyId } = await resolveApiKeyContext(req);
    const url = new URL(req.url);
    const slug = url.searchParams.get("slug");
    const tag = url.searchParams.get("tag");
    const version = url.searchParams.get("version");
    const promptVersionId = url.searchParams.get("prompt_version_id");

    if (!slug && !promptVersionId) return errorResponse("slug or prompt_version_id query parameter required");

    const db = serviceClient();

    const base = db
      .schema("private" as never)
      .from("prompt_versions")
      .select("id, version_number, label, is_stable, system_prompt, user_prompt_template, variables, model_hint, prompts!inner(id, slug, organisation_id)");

    let query;
    if (promptVersionId) {
      query = base.eq("id", promptVersionId).eq("prompts.organisation_id", orgId);
    } else {
      query = base.eq("prompts.organisation_id", orgId).eq("prompts.slug", slug!);
      if (version) {
        query = query.eq("version_number", Number(version));
      } else if (tag) {
        query = query.eq("label", tag);
      } else {
        query = query.eq("is_stable", true);
      }
    }

    const { data: pv } = await query.single();

    if (!pv) return errorResponse("Prompt version not found", 404);

    const prompt = pv.prompts as { id: string; slug: string };

    await db.schema("private" as never).from("sdk_fetch_log").insert({
      organisation_id: orgId,
      api_key_id: apiKeyId,
      prompt_version_id: pv.id,
    }).then(() => {}, () => {});

    return jsonResponse(
      {
        id: pv.id,
        slug: prompt.slug,
        version: pv.version_number,
        tag: pv.label,
        is_stable: pv.is_stable,
        system_prompt: pv.system_prompt,
        user_prompt_template: pv.user_prompt_template,
        variables: pv.variables,
        model_hint: pv.model_hint,
        cached_at: null,
      },
      200,
      { "Cache-Control": "private, max-age=60" },
    );
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
