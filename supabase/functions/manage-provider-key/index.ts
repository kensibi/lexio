import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, serviceClient } from "../_shared/auth.ts";

const SUPPORTED_PROVIDERS = ["anthropic", "openai", "google"] as const;
type Provider = typeof SUPPORTED_PROVIDERS[number];

const BYOK_ALLOWED_PLANS = new Set(["pro", "team", "enterprise"]);

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const ctx = await resolveAuthContext(req);
    const { orgId, role, userId } = ctx;

    // Only org owners and admins may manage provider credentials.
    if (!["owner", "admin"].includes(role)) {
      return errorResponse("Insufficient permissions — owner or admin role required", 403);
    }

    const db = serviceClient();
    const privateDb = db.schema("private" as never);

    // Verify the org's plan allows BYOK before any write operation.
    // GET is allowed for all admin/owner users regardless of plan so they can
    // see the current state and understand what they need to upgrade to.
    if (req.method !== "GET") {
      // @ts-ignore
      const { data: org } = await privateDb
        .from("organisations")
        .select("plan, byok_enabled")
        .eq("id", orgId)
        .single();

      const planAllowed = BYOK_ALLOWED_PLANS.has(org?.plan ?? "free");
      const byokEnabled = org?.byok_enabled ?? false;

      if (!planAllowed || !byokEnabled) {
        return errorResponse(
          "BYOK provider keys require Pro plan or above with BYOK enabled. Upgrade at /app/settings/billing.",
          403,
        );
      }
    }

    if (req.method === "GET") {
      // @ts-ignore
      const { data, error } = await privateDb
        .from("api_keys")
        .select("byok_provider, created_at")
        .eq("organisation_id", orgId)
        .not("byok_provider", "is", null)
        .like("name", "__byok__%")
        .is("revoked_at", null);

      if (error) return errorResponse(error.message, 500);

      const credentials = (data ?? []).map((r: { byok_provider: string; created_at: string }) => ({
        provider: r.byok_provider,
        created_at: r.created_at,
      }));

      return jsonResponse({ credentials });
    }

    if (req.method === "POST") {
      const { provider, plaintext_key } = await req.json();

      if (!SUPPORTED_PROVIDERS.includes(provider as Provider)) {
        return errorResponse(`Unsupported provider. Must be one of: ${SUPPORTED_PROVIDERS.join(", ")}`, 400);
      }
      if (!plaintext_key || typeof plaintext_key !== "string" || plaintext_key.trim().length === 0) {
        return errorResponse("plaintext_key is required", 400);
      }

      // Resolve internal user id (required NOT NULL FK on api_keys.created_by).
      // @ts-ignore
      const { data: internalUser } = await privateDb
        .from("users")
        .select("id")
        .eq("supabase_auth_id", userId)
        .single();

      if (!internalUser?.id) return errorResponse("User record not found", 500);

      // Generate a unique key_hash so the global unique index on key_hash is satisfied.
      // Provider-credential rows are never used for SDK auth, so this value is opaque.
      const randomBytes = crypto.getRandomValues(new Uint8Array(32));
      const uniqueHash = Array.from(randomBytes).map((b) => b.toString(16).padStart(2, "0")).join("");

      // Check whether a row already exists for this org+provider.
      // @ts-ignore
      const { data: existing } = await privateDb
        .from("api_keys")
        .select("id, byok_vault_secret_id")
        .eq("organisation_id", orgId)
        .eq("byok_provider", provider)
        .like("name", "__byok__%")
        .is("revoked_at", null)
        .maybeSingle();

      if (existing?.id) {
        // Update the existing vault secret in-place — the DB row keeps the same vault ID.
        const { error: vaultErr } = await db.rpc("byok_update_secret", {
          p_id: existing.byok_vault_secret_id,
          p_secret: plaintext_key.trim(),
        });
        if (vaultErr) return errorResponse(vaultErr.message, 500);
      } else {
        // Store the plaintext key in Supabase Vault; keep only the opaque secret ID.
        const { data: vaultId, error: vaultErr } = await db.rpc("byok_store_secret", {
          p_name: `byok_${orgId}_${provider}`,
          p_secret: plaintext_key.trim(),
        });
        if (vaultErr) return errorResponse(vaultErr.message, 500);

        // @ts-ignore
        const { error } = await privateDb
          .from("api_keys")
          .insert({
            organisation_id: orgId,
            created_by: internalUser.id,
            name: `__byok__${provider}`,
            key_prefix: "",
            key_hash: uniqueHash,
            scopes: [],
            byok_provider: provider,
            byok_vault_secret_id: vaultId,
          });
        if (error) return errorResponse(error.message, 500);
      }

      return jsonResponse({ provider, registered: true });
    }

    if (req.method === "DELETE") {
      const { provider } = await req.json();

      if (!provider) return errorResponse("provider is required", 400);

      // Fetch the vault secret ID before revoking so we can clean up vault storage.
      // @ts-ignore
      const { data: existing } = await privateDb
        .from("api_keys")
        .select("id, byok_vault_secret_id")
        .eq("organisation_id", orgId)
        .eq("byok_provider", provider)
        .like("name", "__byok__%")
        .is("revoked_at", null)
        .maybeSingle();

      if (existing?.byok_vault_secret_id) {
        await db.rpc("byok_delete_secret", { p_id: existing.byok_vault_secret_id });
      }

      // @ts-ignore
      const { error } = await privateDb
        .from("api_keys")
        .update({ revoked_at: new Date().toISOString(), byok_vault_secret_id: null })
        .eq("organisation_id", orgId)
        .eq("byok_provider", provider)
        .like("name", "__byok__%");

      if (error) return errorResponse(error.message, 500);

      return jsonResponse({ provider, revoked: true });
    }

    return errorResponse("Method not allowed", 405);
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
