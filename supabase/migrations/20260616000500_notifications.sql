CREATE TABLE private.notifications (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id    uuid REFERENCES private.organisations(id),
  recipient_user_id  uuid REFERENCES private.users(id),
  recipient_email    varchar(320) NOT NULL,
  type               varchar(80)  NOT NULL,
  channel            varchar(20)  NOT NULL DEFAULT 'email',
  status             varchar(20)  NOT NULL DEFAULT 'pending',
  subject            text,
  template_key       varchar(120) NOT NULL,
  payload            jsonb        NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key         text,
  attempts           integer     NOT NULL DEFAULT 0,
  scheduled_at       timestamptz NOT NULL DEFAULT now(),
  sent_at            timestamptz,
  failed_at          timestamptz,
  last_attempt_at    timestamptz,
  provider           varchar(50),
  provider_message_id text,
  error_message      text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT notifications_channel_valid CHECK (channel IN ('email')),
  CONSTRAINT notifications_status_valid CHECK (status IN ('pending','sending','sent','failed','canceled')),
  CONSTRAINT notifications_type_valid CHECK (
    type IN (
      'registration.successful',
      'password.reset',
      'evaluation.result'
    )
  )
);

CREATE UNIQUE INDEX notifications_dedupe_active_idx
  ON private.notifications (dedupe_key)
  WHERE dedupe_key IS NOT NULL
    AND status IN ('pending','sending','sent');

CREATE INDEX notifications_pending_idx
  ON private.notifications (scheduled_at, created_at)
  WHERE status = 'pending';

CREATE INDEX notifications_org_created_idx
  ON private.notifications (organisation_id, created_at DESC);

CREATE TRIGGER notifications_updated_at
  BEFORE UPDATE ON private.notifications
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE OR REPLACE VIEW api.my_notifications AS
SELECT
  id,
  type,
  channel,
  status,
  subject,
  template_key,
  payload,
  scheduled_at,
  sent_at,
  failed_at,
  error_message,
  created_at
FROM private.notifications
WHERE organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid;
