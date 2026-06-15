import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, serviceClient } from "../_shared/auth.ts";

const STRIPE_SECRET = Deno.env.get("STRIPE_SECRET_KEY")!;

async function stripePost(path: string, body: Record<string, string>): Promise<unknown> {
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(body).toString(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message ?? `Stripe error ${res.status}`);
  return data;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const ctx = await resolveAuthContext(req);
    const db = serviceClient();

    const { data: org } = await db
      .schema("private" as never)
      .from("organisations")
      .select("id, name, stripe_customer_id")
      .eq("id", ctx.orgId)
      .single();

    if (!org) return errorResponse("Organisation not found", 404);

    let customerId = org.stripe_customer_id;

    // Create Stripe customer if not exists
    if (!customerId) {
      const { data: user } = await db
        .schema("private" as never)
        .from("users")
        .select("email")
        .eq("supabase_auth_id", ctx.userId)
        .single();

      const customer = await stripePost("/customers", {
        name: org.name,
        email: user?.email ?? "",
        metadata: JSON.stringify({ organisation_id: org.id }),
      }) as { id: string };

      customerId = customer.id;
      await db.schema("private" as never).from("organisations").update({ stripe_customer_id: customerId }).eq("id", org.id);
    }

    const { return_url } = await req.json().catch(() => ({}));
    const portal = await stripePost("/billing_portal/sessions", {
      customer: customerId,
      return_url: return_url ?? `${Deno.env.get("APP_URL") ?? "https://app.lexio.studio"}/settings/billing`,
    }) as { url: string };

    return jsonResponse({ url: portal.url });
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
