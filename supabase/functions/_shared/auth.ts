import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export interface AuthContext {
  userId: string;
  orgId: string;
  role: string;
  client: SupabaseClient;
}

export function serviceClient(): SupabaseClient {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
}

export async function resolveAuthContext(req: Request): Promise<AuthContext> {
  const jwt = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!jwt) throw new Error("Missing authorization header");

  const client = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { global: { headers: { Authorization: `Bearer ${jwt}` } } },
  );

  const { data: { user }, error } = await createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
  ).auth.getUser(jwt);

  if (error || !user) throw new Error("Invalid token");

  const orgId = user.app_metadata?.organisation_id;
  if (!orgId) throw new Error("Token missing organisation_id");

  const role = user.app_metadata?.org_role ?? "member";

  return { userId: user.id, orgId, role, client };
}

export async function resolveApiKeyContext(
  req: Request,
): Promise<{ orgId: string; apiKeyId: string; scopes: string[] }> {
  const raw = req.headers.get("x-api-key") ?? req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!raw) throw new Error("Missing API key");

  // Prefix format: first 16 chars + "_" — matches generate-api-key storage format
  const prefix = raw.slice(0, 16) + "_";
  const enc = new TextEncoder();
  const hashBuf = await crypto.subtle.digest("SHA-256", enc.encode(raw));
  const hashHex = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");

  const db = serviceClient();
  const { data, error } = await db
    .schema("private" as never)
    .from("api_keys")
    .select("id, organisation_id, scopes, revoked_at")
    .eq("key_prefix", prefix)
    .eq("key_hash", hashHex)
    .single();

  if (error || !data) throw new Error("Invalid API key");
  if (data.revoked_at) throw new Error("API key revoked");

  return { orgId: data.organisation_id, apiKeyId: data.id, scopes: data.scopes ?? [] };
}
