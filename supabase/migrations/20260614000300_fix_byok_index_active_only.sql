-- The original BYOK provider index (20260614000100) was created without the
-- revoked_at IS NULL predicate, which prevented re-adding a provider after removal.
-- Drop and recreate with the active-only predicate.
DROP INDEX IF EXISTS private.api_keys_org_byok_provider_unique;

CREATE UNIQUE INDEX api_keys_org_byok_provider_unique
  ON private.api_keys (organisation_id, byok_provider)
  WHERE byok_provider IS NOT NULL AND revoked_at IS NULL;
