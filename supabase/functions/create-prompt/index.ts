import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, serviceClient } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const ctx = await resolveAuthContext(req);
    const { slug, name, description, tags } = await req.json();

    if (!slug || !name) return errorResponse("slug and name are required");
    if (!/^[a-z0-9-]+$/.test(slug)) return errorResponse("slug must be lowercase alphanumeric with hyphens");
    if (tags !== undefined && (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string"))) {
      return errorResponse("tags must be an array of strings");
    }

    const db = serviceClient();

    const { data: internalUser } = await db
      .schema("private" as never)
      .from("users")
      .select("id")
      .eq("supabase_auth_id", ctx.userId)
      .single();

    // Check slug uniqueness within org
    const { data: existing } = await db
      .schema("private" as never)
      .from("prompts")
      .select("id")
      .eq("organisation_id", ctx.orgId)
      .eq("slug", slug)
      .maybeSingle();

    if (existing) return errorResponse("Slug already exists in this organisation", 409);

    const { data, error } = await db
      .schema("private" as never)
      .from("prompts")
      .insert({
        organisation_id: ctx.orgId,
        created_by: internalUser?.id,
        slug,
        name,
        description,
        tags: tags ?? [],
      })
      .select("id, slug, name, description, tags, created_at")
      .single();

    if (error) return errorResponse(error.message, 500);

    return jsonResponse(data, 201);
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
