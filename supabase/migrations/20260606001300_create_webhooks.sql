CREATE TABLE private.webhooks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id  uuid          NOT NULL REFERENCES private.organisations(id),
  url              varchar(2048) NOT NULL,
  events           text[]        NOT NULL,
  signing_secret   varchar(64)   NOT NULL,
  is_active        boolean       NOT NULL DEFAULT true,
  last_triggered_at timestamptz,
  created_at       timestamptz   NOT NULL DEFAULT now(),

  CONSTRAINT webhooks_url_https CHECK (url LIKE 'https://%'),
  CONSTRAINT webhooks_events_valid CHECK (
    events <@ ARRAY[
      'prompt.stable.updated',
      'comparison.complete',
      'quota.warning'
    ]::text[]
  )
);

CREATE INDEX webhooks_org_active_idx
  ON private.webhooks (organisation_id)
  WHERE is_active = true;
