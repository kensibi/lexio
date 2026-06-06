import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, serviceClient } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const ctx = await resolveAuthContext(req);
    const { prompt_id, system_prompt, user_prompt_template, variable_schema, label, model_hint, temperature, max_tokens, change_note } = await req.json();

    if (!prompt_id || !user_prompt_template) return errorResponse("prompt_id and user_prompt_template are required");

    const db = serviceClient();

    // Verify ownership
    const { data: prompt } = await db
      .schema("private" as never)
      .from("prompts")
      .select("id")
      .eq("id", prompt_id)
      .eq("organisation_id", ctx.orgId)
      .single();

    if (!prompt) return errorResponse("Prompt not found", 404);

    const { data: internalUser } = await db
      .schema("private" as never)
      .from("users")
      .select("id")
      .eq("supabase_auth_id", ctx.userId)
      .single();

    // Get next version number (UNIQUE constraint protects against races)
    const { data: latest } = await db
      .schema("private" as never)
      .from("prompt_versions")
      .select("version_number")
      .eq("prompt_id", prompt_id)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    const versionNumber = (latest?.version_number ?? 0) + 1;

    const { data, error } = await db
      .schema("private" as never)
      .from("prompt_versions")
      .insert({
        prompt_id,
        created_by: internalUser?.id,
        version_number: versionNumber,
        label: label ?? "draft",
        system_prompt: system_prompt ?? null,
        user_prompt_template,
        variables: variable_schema ?? {},
        model_hint: model_hint ?? null,
        temperature: temperature ?? null,
        max_tokens: max_tokens ?? null,
        change_note: change_note ?? null,
      })
      .select("id, version_number, label, is_stable, created_at")
      .single();

    if (error) return errorResponse(error.message, 500);

    return jsonResponse(data, 201);
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
