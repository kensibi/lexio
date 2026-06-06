import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import { verifyQStashSignature } from "../_shared/qstash.ts";
import { decryptByok, encryptByok } from "../_shared/crypto.ts";

const BATCH_SIZE = 50;

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();
  if (!verifyQStashSignature(req)) return errorResponse("Unauthorized", 401);

  const currentVersion = parseInt(Deno.env.get("BYOK_MASTER_KEY_VERSION") ?? "1");
  const nextVersion = currentVersion + 1;

  // Verify next key is available before starting
  if (!Deno.env.get(`BYOK_MASTER_ENCRYPTION_KEY_V${nextVersion}`)) {
    return errorResponse(`Missing BYOK_MASTER_ENCRYPTION_KEY_V${nextVersion}`, 400);
  }

  try {
    const db = serviceClient();

    // Count rows to process
    const { count } = await db
      .schema("private" as never)
      .from("api_keys")
      .select("id", { count: "exact" })
      .not("byok_encrypted_key", "is", null)
      .eq("byok_key_version", currentVersion);

    let offset = 0;
    let rotated = 0;

    while (offset < (count ?? 0)) {
      const { data: batch } = await db
        .schema("private" as never)
        .from("api_keys")
        .select("id, byok_encrypted_key")
        .not("byok_encrypted_key", "is", null)
        .eq("byok_key_version", currentVersion)
        .range(offset, offset + BATCH_SIZE - 1);

      if (!batch?.length) break;

      for (const row of batch) {
        const { plaintext } = await decryptByok(row.byok_encrypted_key);
        // Temporarily bump version env so encryptByok uses next version
        const origVersion = Deno.env.get("BYOK_MASTER_KEY_VERSION");
        (Deno.env as unknown as { set(k: string, v: string): void }).set("BYOK_MASTER_KEY_VERSION", String(nextVersion));
        const newCiphertext = await encryptByok(plaintext);
        (Deno.env as unknown as { set(k: string, v: string): void }).set("BYOK_MASTER_KEY_VERSION", origVersion ?? "1");

        await db.schema("private" as never).from("api_keys").update({
          byok_encrypted_key: newCiphertext,
          byok_key_version: nextVersion,
        }).eq("id", row.id);

        rotated++;
      }

      offset += BATCH_SIZE;
    }

    // Never log plaintext keys
    console.log(`BYOK rotation complete: ${rotated} keys rotated v${currentVersion}→v${nextVersion}`);

    return jsonResponse({ rotated, from_version: currentVersion, to_version: nextVersion });
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
