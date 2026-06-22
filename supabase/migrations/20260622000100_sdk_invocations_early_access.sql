-- sdk_invocations: logs every GET /sdk/prompts?slug= hit for analytics
CREATE TABLE private.sdk_invocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES private.organisations(id) ON DELETE CASCADE,
  prompt_id uuid REFERENCES private.prompts(id) ON DELETE SET NULL,
  version_id uuid REFERENCES private.prompt_versions(id) ON DELETE SET NULL,
  api_key_id uuid REFERENCES private.api_keys(id) ON DELETE SET NULL,
  slug text,
  label text,
  latency_ms integer,
  status_code smallint NOT NULL DEFAULT 200,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sdk_invocations_org_ts ON private.sdk_invocations (org_id, created_at DESC);
CREATE INDEX sdk_invocations_prompt ON private.sdk_invocations (prompt_id, created_at DESC);

-- early_access_signups: stores early access registrations
CREATE TABLE private.early_access_signups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  company text,
  use_case text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX early_access_signups_created ON private.early_access_signups (created_at DESC);
