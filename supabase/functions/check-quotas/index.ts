import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import { verifyQStashSignature } from "../_shared/qstash.ts";

const STRIPE_SECRET = Deno.env.get("STRIPE_SECRET_KEY")!;
const OVERAGE_PRICE_PER_MILLION = 0.50;

async function stripeUsageRecord(subscriptionItemId: string, quantity: number, idempotencyKey: string): Promise<void> {
  const res = await fetch(`https://api.stripe.com/v1/subscription_items/${subscriptionItemId}/usage_records`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": idempotencyKey,
    },
    body: new URLSearchParams({
      quantity: String(quantity),
      action: "increment",
    }).toString(),
  });
  if (!res.ok) throw new Error(`Stripe usage record failed: ${await res.text()}`);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();
  if (!verifyQStashSignature(req)) return errorResponse("Unauthorized", 401);

  try {
    const db = serviceClient();
    const now = new Date();
    const periodStart = new Date(now);
    periodStart.setMinutes(0, 0, 0);
    const periodEnd = new Date(periodStart.getTime() + 3_600_000);
    const periodStartUnix = Math.floor(periodStart.getTime() / 1000);

    // Get all paid orgs
    const { data: orgs } = await db
      .schema("private" as never)
      .from("organisations")
      .select("id, plan, monthly_token_limit, token_overage_hard_cap, stripe_subscription_item_id")
      .in("plan", ["pro", "team", "enterprise"]);

    let processed = 0;
    for (const org of orgs ?? []) {
      // Check if already reported for this hour
      const { data: existing } = await db
        .schema("private" as never)
        .from("billing_hourly_ledger")
        .select("id, stripe_reported_at")
        .eq("organisation_id", org.id)
        .eq("period_start", periodStart.toISOString())
        .maybeSingle();

      if (existing?.stripe_reported_at) continue; // already done

      // Sum token usage for this org this hour
      const { data: usage } = await db
        .schema("private" as never)
        .from("token_usage")
        .select("input_tokens, output_tokens, cost_usd")
        .eq("organisation_id", org.id)
        .gte("recorded_at", periodStart.toISOString())
        .lt("recorded_at", periodEnd.toISOString());

      const totalTokens = (usage ?? []).reduce((s, r) => s + (r.input_tokens ?? 0) + (r.output_tokens ?? 0), 0);
      const totalCost = (usage ?? []).reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);
      const overageTokens = Math.max(0, totalTokens - (org.monthly_token_limit ?? 0));
      const overageCost = (overageTokens / 1_000_000) * OVERAGE_PRICE_PER_MILLION;

      // Upsert ledger row
      const { data: ledger, error: ledgerErr } = await db
        .schema("private" as never)
        .from("billing_hourly_ledger")
        .upsert({
          organisation_id: org.id,
          period_start: periodStart.toISOString(),
          period_end: periodEnd.toISOString(),
          total_tokens: totalTokens,
          overage_tokens: overageTokens,
          total_cost_usd: totalCost,
          overage_cost_usd: overageCost,
        }, { onConflict: "organisation_id,period_start" })
        .select("id")
        .single();

      if (ledgerErr) continue;

      // Report overage to Stripe
      if (overageTokens > 0 && org.stripe_subscription_item_id) {
        const idempotencyKey = `${org.id}:${periodStartUnix}`;
        try {
          await stripeUsageRecord(
            org.stripe_subscription_item_id,
            Math.ceil(overageTokens / 1_000_000),
            idempotencyKey,
          );
          await db
            .schema("private" as never)
            .from("billing_hourly_ledger")
            .update({ stripe_reported_at: new Date().toISOString() })
            .eq("id", ledger!.id);
        } catch { /* ledger row remains with null stripe_reported_at — retried next hour */ }
      }

      processed++;
    }

    return jsonResponse({ processed, period_start: periodStart.toISOString() });
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
