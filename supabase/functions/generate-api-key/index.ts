import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, serviceClient } from "../_shared/auth.ts";
import { encryptByok } from "../_shared/crypto.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const ctx = await resolveAuthContext(req);
    const { name, scopes, byok_provider, byok_plaintext_key } = await req.json();

    if (!name || !scopes?.length) return errorResponse("name and scopes are required");

    // Generate key: lx_live_<32 random bytes hex>
    const randomBytes = crypto.getRandomValues(new Uint8Array(32));
    const rawKey = "lx_live_" + Array.from(randomBytes).map((b) => b.toString(16).padStart(2, "0")).join("");
    const prefix = rawKey.slice(0, 16) + "_";

    const enc = new TextEncoder();
    const hashBuf = await crypto.subtle.digest("SHA-256", enc.encode(rawKey));
    const keyHash = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");

    // Look up internal user id
    const db = serviceClient();
    const { data: internalUser } = await db
      .schema("private" as never)
      .from("users")
      .select("id")
      .eq("supabase_auth_id", ctx.userId)
      .single();

    const record: Record<string, unknown> = {
      organisation_id: ctx.orgId,
      created_by: internalUser?.id,
      name,
      key_prefix: prefix,
      key_hash: keyHash,
      scopes,
    };

    if (byok_provider && byok_plaintext_key) {
      record.byok_provider = byok_provider;
      record.byok_encrypted_key = await encryptByok(byok_plaintext_key);
      record.byok_key_version = parseInt(Deno.env.get("BYOK_MASTER_KEY_VERSION") ?? "1");
    }

    const { data, error } = await db
      .schema("private" as never)
      .from("api_keys")
      .insert(record)
      .select("id, name, key_prefix, scopes, byok_provider, created_at")
      .single();

    if (error) return errorResponse(error.message, 500);

    // Return raw key once — never stored
    return jsonResponse({ ...data, raw_key: rawKey });
  } catch (e) {
    return errorResponse((e as Error).message, 401);
  }
});
