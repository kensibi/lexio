import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient, resolveApiKeyContext, resolveAuthContext } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    let orgId: string;
    let userId: string | null = null;

    const apiKeyHeader = req.headers.get("x-api-key");
    if (apiKeyHeader) {
      const ctx = await resolveApiKeyContext(req);
      orgId = ctx.orgId;
    } else {
      const ctx = await resolveAuthContext(req);
      orgId = ctx.orgId;
      userId = ctx.userId;
    }

    const { suggestion_id } = await req.json();
    if (!suggestion_id) return errorResponse("suggestion_id required");

    const db = serviceClient();
    const privateDb = db.schema("private" as never);

    // @ts-ignore
    const { data: suggestion } = await privateDb
      .from("prompt_suggestions")
      .select("id, organisation_id, prompt_version_id, revised_prompt_text, revised_system_prompt")
      .eq("id", suggestion_id)
      .eq("organisation_id", orgId)
      .single();

    if (!suggestion) return errorResponse("Suggestion not found", 404);

    // Determine next version_number
    let versionNumber = 1;
    if (suggestion.prompt_version_id) {
      // @ts-ignore
      const { data: pv } = await privateDb
        .from("prompt_versions")
        .select("prompt_id, version_number")
        .eq("id", suggestion.prompt_version_id)
        .single();

      if (pv) {
        // @ts-ignore
        const { data: latest } = await privateDb
          .from("prompt_versions")
          .select("version_number")
          .eq("prompt_id", pv.prompt_id)
          .order("version_number", { ascending: false })
          .limit(1)
          .single();

        versionNumber = (latest?.version_number ?? 0) + 1;

        // @ts-ignore
        const { data: newVersion, error: insertErr } = await privateDb
          .from("prompt_versions")
          .insert({
            prompt_id: pv.prompt_id,
            version_number: versionNumber,
            user_prompt_template: suggestion.revised_prompt_text,
            system_prompt: suggestion.revised_system_prompt ?? null,
          })
          .select("id")
          .single();

        if (insertErr) return errorResponse(insertErr.message, 500);

        // @ts-ignore
        await privateDb
          .from("prompt_suggestions")
          .update({ applied_version_id: newVersion.id })
          .eq("id", suggestion_id);

        // @ts-ignore
        await privateDb.from("suggestion_events").insert({
          suggestion_id,
          event_type: "applied",
          user_id: userId ?? null,
        });

        return jsonResponse({ new_version_id: newVersion.id });
      }
    }

    return errorResponse("No prompt_version_id on suggestion — cannot create version", 400);
  } catch (e) {
    console.error("[apply-suggestion]", (e as Error).message);
    return errorResponse((e as Error).message, 500);
  }
});
