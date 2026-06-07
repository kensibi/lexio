-- created_by_api_key_id must be nullable — platform users (session JWT) have no API key
ALTER TABLE private.comparisons
  ALTER COLUMN created_by_api_key_id DROP NOT NULL;

-- my_prompts: add computed status and version_count
DROP VIEW IF EXISTS api.my_prompts;
CREATE VIEW api.my_prompts AS
SELECT
  p.id,
  p.slug,
  p.name,
  p.description,
  p.tags,
  p.is_public,
  p.created_at,
  p.updated_at,
  CASE
    WHEN EXISTS (
      SELECT 1 FROM private.prompt_versions pv
      WHERE pv.prompt_id = p.id AND pv.is_stable = true
    ) THEN 'stable'
    WHEN EXISTS (
      SELECT 1 FROM private.prompt_versions pv
      WHERE pv.prompt_id = p.id
    ) THEN 'draft'
    ELSE 'draft'
  END AS status,
  (
    SELECT COUNT(*)::int FROM private.prompt_versions pv
    WHERE pv.prompt_id = p.id
  ) AS version_count
FROM private.prompts p
WHERE p.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
  AND p.deleted_at IS NULL;

-- my_api_keys: add is_byok, filter to active keys only
DROP VIEW IF EXISTS api.my_api_keys;
CREATE VIEW api.my_api_keys AS
SELECT
  k.id,
  k.name,
  k.key_prefix,
  k.scopes,
  k.byok_provider,
  (k.byok_provider IS NOT NULL) AS is_byok,
  k.last_used_at,
  k.expires_at,
  k.revoked_at,
  k.created_at
FROM private.api_keys k
WHERE k.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
  AND k.revoked_at IS NULL;

-- my_comparisons: add duration_ms and expose prompt/raw fields
DROP VIEW IF EXISTS api.my_comparisons;
CREATE VIEW api.my_comparisons AS
SELECT
  c.id,
  c.status,
  c.model_ids,
  c.eval_criteria,
  c.prompt_version_id,
  c.raw_prompt_text,
  c.variable_values,
  c.created_at,
  c.completed_at,
  EXTRACT(EPOCH FROM (c.completed_at - c.created_at)) * 1000 AS duration_ms
FROM private.comparisons c
WHERE c.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid;

-- my_team_members: org members list for settings/team
DROP VIEW IF EXISTS api.my_team_members;
CREATE VIEW api.my_team_members AS
SELECT
  u.id,
  u.email,
  u.display_name,
  u.role,
  u.created_at AS joined_at,
  u.last_login_at
FROM private.users u
WHERE u.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
  AND u.deleted_at IS NULL;

-- my_organisation: current org plan and limits
DROP VIEW IF EXISTS api.my_organisation;
CREATE VIEW api.my_organisation AS
SELECT
  o.id,
  o.name,
  o.slug,
  o.plan,
  o.monthly_token_limit,
  o.token_overage_hard_cap,
  o.platform_invocations_per_month,
  o.platform_invocation_hard_cap
FROM private.organisations o
WHERE o.id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid;
