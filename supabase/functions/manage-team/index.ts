import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, serviceClient } from "../_shared/auth.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const ctx = await resolveAuthContext(req);
    if (!["owner", "admin"].includes(ctx.role)) return errorResponse("Insufficient permissions", 403);

    const { action, email, user_id, role } = await req.json();
    const db = serviceClient();

    if (action === "invite") {
      if (!email) return errorResponse("email required");

      const adminClient = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      );
      const { error } = await adminClient.auth.admin.inviteUserByEmail(email, {
        data: { invited_to_org: ctx.orgId, invited_role: role ?? "member" },
      });
      if (error) return errorResponse(error.message, 500);

      return jsonResponse({ invited: true, email });
    }

    if (action === "update_role") {
      if (!user_id || !role) return errorResponse("user_id and role required");

      // Protect last owner
      if (role !== "owner") {
        const { count } = await db
          .schema("private" as never)
          .from("users")
          .select("id", { count: "exact" })
          .eq("organisation_id", ctx.orgId)
          .eq("role", "owner");
        if ((count ?? 0) <= 1) return errorResponse("Cannot demote the last owner", 409);
      }

      await db.schema("private" as never).from("users")
        .update({ role })
        .eq("id", user_id)
        .eq("organisation_id", ctx.orgId);

      return jsonResponse({ updated: true });
    }

    if (action === "remove") {
      if (!user_id) return errorResponse("user_id required");

      // Soft delete + revoke API keys
      await db.schema("private" as never).from("users")
        .update({ deleted_at: new Date().toISOString() })
        .eq("id", user_id)
        .eq("organisation_id", ctx.orgId);

      await db.schema("private" as never).from("api_keys")
        .update({ revoked_at: new Date().toISOString() })
        .eq("created_by", user_id)
        .eq("organisation_id", ctx.orgId);

      return jsonResponse({ removed: true });
    }

    return errorResponse("Unknown action");
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
