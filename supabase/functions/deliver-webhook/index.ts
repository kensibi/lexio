import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import { verifyQStashSignature } from "../_shared/qstash.ts";

async function hmacSign(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return "sha256=" + Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();
  if (!verifyQStashSignature(req)) return errorResponse("Unauthorized", 401);

  try {
    const { org_id, event_type, payload } = await req.json();
    if (!org_id || !event_type) return errorResponse("org_id and event_type required");

    const db = serviceClient();

    // Find all webhooks subscribed to this event
    const { data: webhooks } = await db
      .schema("private" as never)
      .from("webhooks")
      .select("id, url, signing_secret, events")
      .eq("organisation_id", org_id)
      .contains("events", [event_type]);

    for (const hook of webhooks ?? []) {
      const body = JSON.stringify({ event: event_type, ...payload, timestamp: new Date().toISOString() });
      const signature = await hmacSign(hook.signing_secret, body);

      let responseStatus = 0;
      try {
        const res = await fetch(hook.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Lexio-Signature": signature,
            "X-Lexio-Event": event_type,
          },
          body,
        });
        responseStatus = res.status;
      } catch {
        responseStatus = 0;
      }

      await db.schema("private" as never).from("webhook_deliveries").insert({
        webhook_id: hook.id,
        event_type,
        payload,
        response_status: responseStatus,
        delivered_at: new Date().toISOString(),
      });
    }

    return jsonResponse({ delivered: (webhooks ?? []).length });
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
