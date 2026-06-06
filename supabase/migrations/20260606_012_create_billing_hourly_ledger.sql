CREATE TABLE private.billing_hourly_ledger (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id         uuid         NOT NULL REFERENCES private.organisations(id),
  period_start            timestamptz  NOT NULL,
  period_end              timestamptz  NOT NULL,
  comparison_tokens       bigint       NOT NULL DEFAULT 0,
  overage_tokens          bigint       NOT NULL DEFAULT 0,
  stripe_idempotency_key  varchar(128) NOT NULL,
  stripe_reported_at      timestamptz,
  stripe_usage_record_id  varchar(100),
  reconciliation_flag     boolean      NOT NULL DEFAULT false,
  created_at              timestamptz  NOT NULL DEFAULT now(),

  CONSTRAINT billing_hourly_ledger_unique_period UNIQUE (organisation_id, period_start),
  CONSTRAINT billing_hourly_ledger_period_valid CHECK (
    period_end = period_start + INTERVAL '1 hour'
  ),
  CONSTRAINT billing_hourly_ledger_tokens_non_negative CHECK (
    comparison_tokens >= 0 AND overage_tokens >= 0
  )
);

CREATE INDEX billing_hourly_ledger_org_period_idx
  ON private.billing_hourly_ledger (organisation_id, period_start DESC);

CREATE INDEX billing_hourly_ledger_unreconciled_idx
  ON private.billing_hourly_ledger (organisation_id)
  WHERE stripe_reported_at IS NULL;
