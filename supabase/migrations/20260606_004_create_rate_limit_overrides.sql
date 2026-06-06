CREATE TABLE private.rate_limit_overrides (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id         uuid        NOT NULL UNIQUE REFERENCES private.organisations(id),
  api_requests_per_minute integer,
  api_requests_per_day    integer,
  comparisons_per_day     integer,
  concurrent_comparisons  integer,
  monthly_token_limit     bigint,
  reason                  text,
  expires_at              timestamptz,
  created_at              timestamptz  NOT NULL DEFAULT now(),
  created_by_admin        varchar(255) NOT NULL
);

CREATE INDEX rate_limit_overrides_org_idx ON private.rate_limit_overrides (organisation_id);
