-- Partial unique index (PostgreSQL does not support partial unique constraints).
-- Allows manage-provider-key to upsert by org + provider without touching SDK key rows.
-- Active-only index: revoked rows are excluded so the same provider can be
-- re-added after removal without hitting a uniqueness violation.
CREATE UNIQUE INDEX api_keys_org_byok_provider_unique
  ON private.api_keys (organisation_id, byok_provider)
  WHERE byok_provider IS NOT NULL AND revoked_at IS NULL;

-- Recreate view: exclude provider-credential rows (__byok__ prefix) so they
-- never appear on the API Keys settings page or count against the key limit.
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
  AND k.revoked_at IS NULL
  AND k.name NOT LIKE '__byok__%';
