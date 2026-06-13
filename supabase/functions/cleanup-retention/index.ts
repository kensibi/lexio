import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });

  try {
    const db = serviceClient();
    const privateDb = db.schema("private" as never);

    // @ts-ignore
    const { data: orgs, error: orgsErr } = await privateDb
      .from("organisations")
      .select("id, retention_days");

    if (orgsErr) return errorResponse("Failed to load organisations", 500);

    let totalNulled = 0;

    for (const org of (orgs ?? [])) {
      const cutoff = new Date(Date.now() - org.retention_days * 86400_000).toISOString();

      // @ts-ignore
      const { count } = await privateDb
        .from("comparison_results")
        .update({ output_text: null })
        .not("output_text", "is", null)
        .lt("created_at", cutoff)
        .in("comparison_id",
          // @ts-ignore
          privateDb
            .from("comparisons")
            .select("id")
            .eq("organisation_id", org.id)
        );

      totalNulled += count ?? 0;
    }

    return jsonResponse({ nulled: totalNulled });
  } catch (err) {
    return errorResponse((err as Error).message, 500);
  }
});
