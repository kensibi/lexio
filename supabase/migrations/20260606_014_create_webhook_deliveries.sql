CREATE TABLE private.webhook_deliveries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id      uuid         NOT NULL REFERENCES private.webhooks(id),
  event_type      varchar(100) NOT NULL,
  payload         jsonb        NOT NULL,
  response_status integer,
  latency_ms      integer,
  attempt_number  integer      NOT NULL DEFAULT 1,
  delivered_at    timestamptz,
  failed_at       timestamptz,
  error_message   text,
  created_at      timestamptz  NOT NULL DEFAULT now(),

  CONSTRAINT webhook_deliveries_attempt_max CHECK (attempt_number BETWEEN 1 AND 5)
);

CREATE INDEX webhook_deliveries_webhook_created_idx
  ON private.webhook_deliveries (webhook_id, created_at DESC);
