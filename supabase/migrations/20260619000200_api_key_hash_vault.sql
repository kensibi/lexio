-- Move API key hashes from plain-text column to Supabase Vault.
-- key_prefix remains in DB for fast prefix-based lookup.
-- key_hash is removed; key_vault_id points to the vault secret holding the hash.

ALTER TABLE private.api_keys
  ADD COLUMN IF NOT EXISTS key_vault_id uuid;

-- Make key_hash nullable first (for migration safety), then drop it
ALTER TABLE private.api_keys
  ALTER COLUMN key_hash DROP NOT NULL;

-- Vault helper to store a key hash
CREATE OR REPLACE FUNCTION public.lx_store_key_hash(p_name text, p_hash text)
RETURNS uuid LANGUAGE sql SECURITY DEFINER
SET search_path = public, vault, pg_temp AS $$
  SELECT vault.create_secret(p_hash, p_name, NULL);
$$;

-- Vault helper to retrieve a key hash
CREATE OR REPLACE FUNCTION public.lx_get_key_hash(p_id uuid)
RETURNS text LANGUAGE sql SECURITY DEFINER
SET search_path = public, vault, pg_temp AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id = p_id;
$$;

-- Vault helper to delete a key hash
CREATE OR REPLACE FUNCTION public.lx_delete_key_hash(p_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = public, vault, pg_temp AS $$
  DELETE FROM vault.secrets WHERE id = p_id;
$$;

REVOKE EXECUTE ON FUNCTION public.lx_store_key_hash  FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.lx_get_key_hash    FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.lx_delete_key_hash FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.lx_store_key_hash  TO service_role;
GRANT EXECUTE ON FUNCTION public.lx_get_key_hash    TO service_role;
GRANT EXECUTE ON FUNCTION public.lx_delete_key_hash TO service_role;
