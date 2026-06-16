import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { publish } from "./qstash.ts";

export interface NotificationInput {
  organisation_id?: string | null;
  recipient_user_id?: string | null;
  recipient_email: string;
  type: "registration.successful" | "password.reset" | "evaluation.result";
  template_key: "registration_successful" | "password_reset" | "evaluation_result";
  subject?: string;
  payload?: Record<string, unknown>;
  dedupe_key?: string;
  scheduled_at?: string;
}

export async function enqueueNotification(
  db: SupabaseClient,
  input: NotificationInput,
): Promise<string | null> {
  const { data, error } = await db.schema("private" as never)
    .from("notifications")
    .insert({
      organisation_id: input.organisation_id ?? null,
      recipient_user_id: input.recipient_user_id ?? null,
      recipient_email: input.recipient_email,
      type: input.type,
      template_key: input.template_key,
      subject: input.subject ?? null,
      payload: input.payload ?? {},
      dedupe_key: input.dedupe_key ?? null,
      scheduled_at: input.scheduled_at ?? new Date().toISOString(),
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23505") return null;
    throw error;
  }

  const notificationId = data.id as string;
  if (!Deno.env.get("QSTASH_TOKEN") || !Deno.env.get("QSTASH_INTERNAL_SECRET")) {
    return notificationId;
  }

  await publish("send-notification", { notification_id: notificationId }, {
    retries: 3,
    deduplicationId: `notification-${notificationId}`,
  }).catch(() => {});

  return notificationId;
}
