CREATE TABLE private.token_usage (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id   uuid          NOT NULL REFERENCES private.organisations(id),
  api_key_id        uuid          NOT NULL REFERENCES private.api_keys(id),
  user_id           uuid          REFERENCES private.users(id),
  prompt_version_id uuid          REFERENCES private.prompt_versions(id),
  comparison_id     uuid          NOT NULL REFERENCES private.comparisons(id),
  model_id          varchar(100)  NOT NULL,
  input_tokens      integer       NOT NULL,
  output_tokens     integer       NOT NULL,
  cost_usd          numeric(12,8) NOT NULL,
  recorded_at       timestamptz   NOT NULL DEFAULT now()
);

CREATE INDEX token_usage_org_recorded_idx
  ON private.token_usage (organisation_id, recorded_at DESC);

CREATE INDEX token_usage_user_recorded_idx
  ON private.token_usage (user_id, recorded_at DESC)
  WHERE user_id IS NOT NULL;
