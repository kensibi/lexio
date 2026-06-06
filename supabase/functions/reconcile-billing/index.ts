import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import { verifyQStashSignature } from "../_shared/qstash.ts";

const STRIPE_SECRET = Deno.env.get("STRIPE_SECRET_KEY")!;
const MISMATCH_THRESHOLD = 0.05; // 5%

async function stripeGet(path: string): Promise<unknown> {
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    headers: { Authorization: `Bearer ${STRIPE_SECRET}` },
  });
  return res.json();
}

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();
  if (!verifyQStashSignature(req)) return errorResponse("Unauthorized", 401);

  try {
    const db = serviceClient();

    // Get all orgs with Stripe subscriptions
    const { data: orgs } = await db
      .schema("private" as never)
      .from("organisations")
      .select("id, stripe_customer_id, stripe_subscription_id")
      .not("stripe_subscription_id", "is", null);

    const flagged: string[] = [];

    for (const org of orgs ?? []) {
      // Sum reported overage from ledger
      const { data: ledger } = await db
        .schema("private" as never)
        .from("billing_hourly_ledger")
        .select("overage_tokens")
        .eq("organisation_id", org.id)
        .not("stripe_reported_at", "is", null);

      const dbOverage = (ledger ?? []).reduce((s, r) => s + (r.overage_tokens ?? 0), 0);

      // Get Stripe invoice items for this customer
      const stripeData = await stripeGet(
        `/invoice_items?customer=${org.stripe_customer_id}&limit=100`,
      ) as { data?: Array<{ quantity?: number }> };

      const stripeUnits = (stripeData.data ?? []).reduce((s, i) => s + (i.quantity ?? 0), 0);
      const stripeTokens = stripeUnits * 1_000_000;

      const delta = dbOverage > 0 ? Math.abs(dbOverage - stripeTokens) / dbOverage : 0;

      if (delta > MISMATCH_THRESHOLD) {
        flagged.push(org.id);
        // Flag in ledger — never auto-correct Stripe
        await db.schema("private" as never).from("billing_hourly_ledger")
          .update({ reconciliation_flag: true })
          .eq("organisation_id", org.id)
          .not("stripe_reported_at", "is", null);

        console.error(`RECONCILE MISMATCH: org=${org.id} db=${dbOverage} stripe=${stripeTokens} delta=${(delta * 100).toFixed(1)}%`);
      }
    }

    return jsonResponse({ orgs_checked: (orgs ?? []).length, flagged });
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
