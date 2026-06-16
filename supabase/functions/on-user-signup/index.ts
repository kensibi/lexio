import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { serviceClient } from "../_shared/auth.ts";
import { jsonResponse, errorResponse } from "../_shared/cors.ts";
import { enqueueNotification } from "../_shared/notifications.ts";

// Auth Hook — custom_access_token hook. Runs synchronously inside auth transaction.
serve(async (req) => {
  const body = await req.json();
  const user = body?.user;
  if (!user?.id || !user?.email) return errorResponse("Invalid hook payload", 400);

  const db = serviceClient();

  // Derive slug from email domain
  const domain = user.email.split("@")[1] ?? "workspace";
  const baseSlug = domain.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]/g, "-");
  const slug = `${baseSlug}-${user.id.slice(0, 8)}`;

  // Insert organisation
  const { data: org, error: orgErr } = await db
    .schema("private" as never)
    .from("organisations")
    .insert({
      name: user.user_metadata?.organisation_name ?? slug,
      slug,
      plan: "free",
      monthly_token_limit: 500_000,
      token_overage_hard_cap: false,
      platform_invocations_per_month: 50,
      platform_invocation_hard_cap: false,
    })
    .select("id")
    .single();

  if (orgErr) return errorResponse(`Failed to create organisation: ${orgErr.message}`, 500);

  // Insert user
  const { data: createdUser, error: userErr } = await db
    .schema("private" as never)
    .from("users")
    .insert({
      supabase_auth_id: user.id,
      organisation_id: org.id,
      email: user.email,
      display_name: user.user_metadata?.full_name ?? user.email.split("@")[0],
      role: "owner",
    })
    .select("id, display_name")
    .single();

  if (userErr) return errorResponse(`Failed to create user: ${userErr.message}`, 500);

  await enqueueNotification(db, {
    organisation_id: org.id,
    recipient_user_id: createdUser.id,
    recipient_email: user.email,
    type: "registration.successful",
    template_key: "registration_successful",
    dedupe_key: `registration-successful:${user.id}`,
    payload: {
      display_name: createdUser.display_name ?? user.email.split("@")[0],
      app_url: Deno.env.get("APP_URL") ?? "https://lexio.studio/app/dashboard",
    },
  }).catch(() => {});

  // Stamp organisation_id and org_role into app_metadata (JWT claims)
  return jsonResponse({
    user_id: user.id,
    app_metadata: {
      organisation_id: org.id,
      org_role: "owner",
    },
  });
});
