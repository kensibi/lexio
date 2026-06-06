CREATE TABLE private.sdk_fetch_log (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id   uuid        NOT NULL REFERENCES private.organisations(id),
  api_key_id        uuid        NOT NULL REFERENCES private.api_keys(id),
  user_id           uuid        REFERENCES private.users(id),
  prompt_version_id uuid        REFERENCES private.prompt_versions(id),
  recorded_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX sdk_fetch_log_org_recorded_idx
  ON private.sdk_fetch_log (organisation_id, recorded_at DESC);
