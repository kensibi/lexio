import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, serviceClient } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const ctx = await resolveAuthContext(req);
    const { prompt_id, template, variable_schema, label } = await req.json();

    if (!prompt_id || !template) return errorResponse("prompt_id and template are required");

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

    // Atomic version number via DB function to prevent duplicates under concurrent inserts
    const { data, error } = await db.rpc("create_prompt_version_atomic", {
      p_prompt_id: prompt_id,
      p_created_by: internalUser?.id,
      p_template: template,
      p_variable_schema: variable_schema ?? {},
      p_label: label ?? null,
    });

    if (error) return errorResponse(error.message, 500);

    return jsonResponse(data, 201);
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
