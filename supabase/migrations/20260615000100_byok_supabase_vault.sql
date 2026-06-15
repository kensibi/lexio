-- Migrate BYOK provider keys from application-layer AES-GCM encryption
-- to Supabase Vault (pgsodium) for database-managed encryption at rest.
--
-- Existing BYOK rows are revoked because their ciphertext depended on
-- BYOK_MASTER_ENCRYPTION_KEY env vars that are no longer used. Org owners
-- must re-enter provider keys via the Provider Keys settings page.

-- Revoke all active BYOK provider-credential rows so they cannot be resolved
-- with the old crypto path and owners are prompted to re-enter them.
UPDATE private.api_keys
SET revoked_at = now()
WHERE byok_provider IS NOT NULL
  AND revoked_at IS NULL;

-- Add vault secret reference; nullable because rows may be temporarily in-flight.
ALTER TABLE private.api_keys
  ADD COLUMN byok_vault_secret_id uuid;

-- Drop old application-layer encryption columns (ciphertext is now worthless
-- because the master-key env vars are removed).
ALTER TABLE private.api_keys
  DROP COLUMN IF EXISTS byok_encrypted_key,
  DROP COLUMN IF EXISTS byok_key_version;

-- ── Vault helper functions ────────────────────────────────────────────────────
-- SECURITY DEFINER so they execute as the owning role (postgres) which has
-- full access to the vault schema. EXECUTE is restricted to service_role so
-- these cannot be called from anon or authenticated PostgREST requests.

CREATE OR REPLACE FUNCTION public.byok_store_secret(p_name text, p_secret text)
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, vault, pg_temp
AS $$
  SELECT vault.create_secret(p_secret, p_name, NULL);
$$;

CREATE OR REPLACE FUNCTION public.byok_update_secret(p_id uuid, p_secret text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, vault, pg_temp
AS $$
  SELECT vault.update_secret(p_id, p_secret, NULL, NULL);
$$;

CREATE OR REPLACE FUNCTION public.byok_get_secret(p_id uuid)
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, vault, pg_temp
AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id = p_id;
$$;

CREATE OR REPLACE FUNCTION public.byok_delete_secret(p_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, vault, pg_temp
AS $$
  SELECT vault.delete_secret(p_id);
$$;

-- Restrict to service_role only — never callable by anon or authenticated users.
REVOKE EXECUTE ON FUNCTION public.byok_store_secret   FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.byok_update_secret  FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.byok_get_secret     FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.byok_delete_secret  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.byok_store_secret   TO service_role;
GRANT EXECUTE ON FUNCTION public.byok_update_secret  TO service_role;
GRANT EXECUTE ON FUNCTION public.byok_get_secret     TO service_role;
GRANT EXECUTE ON FUNCTION public.byok_delete_secret  TO service_role;
