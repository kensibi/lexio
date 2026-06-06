import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import { publish } from "../_shared/qstash.ts";

const STRIPE_WEBHOOK_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET")!;

// Minimal Stripe signature verification
async function verifyStripeSignature(payload: string, sigHeader: string): Promise<boolean> {
  const parts = Object.fromEntries(sigHeader.split(",").map((p) => p.split("=")));
  const timestamp = parts["t"];
  const sig = parts["v1"];
  if (!timestamp || !sig) return false;

  const signedPayload = `${timestamp}.${payload}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(STRIPE_WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedPayload));
  const expected = Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return expected === sig;
}

const PLAN_MAP: Record<string, string> = {
  // Stripe price ID → plan name — populated via env vars
};

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  const payload = await req.text();
  const sigHeader = req.headers.get("stripe-signature") ?? "";

  if (!await verifyStripeSignature(payload, sigHeader)) {
    return errorResponse("Invalid Stripe signature", 401);
  }

  try {
    const event = JSON.parse(payload);
    const db = serviceClient();

    if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.created") {
      const sub = event.data.object;
      const stripeCustomerId = sub.customer;

      // Find org by stripe_customer_id
      const { data: org } = await db
        .schema("private" as never)
        .from("organisations")
        .select("id")
        .eq("stripe_customer_id", stripeCustomerId)
        .single();

      if (org) {
        const priceId = sub.items?.data?.[0]?.price?.id;
        const plan = Deno.env.get(`STRIPE_PRICE_${priceId?.toUpperCase().replace(/-/g, "_")}`) ?? "pro";
        const subscriptionItemId = sub.items?.data?.[0]?.id;

        await db.schema("private" as never).from("organisations").update({
          plan,
          stripe_subscription_id: sub.id,
          stripe_subscription_item_id: subscriptionItemId,
        }).eq("id", org.id);

        // Bust rate limit cache for affected org
        await publish("bust-rate-limit-cache", { org_id: org.id }).catch(() => {});
      }
    }

    if (event.type === "customer.subscription.deleted") {
      const sub = event.data.object;
      const { data: org } = await db
        .schema("private" as never)
        .from("organisations")
        .select("id")
        .eq("stripe_customer_id", sub.customer)
        .single();

      if (org) {
        await db.schema("private" as never).from("organisations").update({
          plan: "free",
          stripe_subscription_id: null,
          stripe_subscription_item_id: null,
        }).eq("id", org.id);
        await publish("bust-rate-limit-cache", { org_id: org.id }).catch(() => {});
      }
    }

    if (event.type === "invoice.payment_failed") {
      const invoice = event.data.object;
      const { data: org } = await db
        .schema("private" as never)
        .from("organisations")
        .select("id")
        .eq("stripe_customer_id", invoice.customer)
        .single();

      if (org) {
        await db.schema("private" as never).from("organisations").update({ payment_failed: true }).eq("id", org.id);
      }
    }

    return jsonResponse({ received: true });
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
