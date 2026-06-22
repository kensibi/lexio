-- Allow API-key-created prompts (no Supabase auth user)
ALTER TABLE private.prompts ALTER COLUMN created_by DROP NOT NULL;

-- Service-role vault RPC for API-key callers (no auth.uid() available)
CREATE OR REPLACE FUNCTION private.create_prompt_version_with_vault_service(
  p_prompt_id uuid,
  p_version_number int,
  p_label text,
  p_template_text text,
  p_variable_schema jsonb,
  p_org_id uuid,
  p_api_key_id uuid DEFAULT NULL
) RETURNS TABLE(id uuid, vault_secret_id uuid)
SECURITY DEFINER
LANGUAGE plpgsql AS $$
DECLARE
  v_secret_id uuid;
  v_version_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM private.prompts
    WHERE id = p_prompt_id
      AND organisation_id = p_org_id
      AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Prompt not found or access denied';
  END IF;

  SELECT vault.create_secret(
    p_template_text,
    'prompt_' || p_prompt_id || '_v' || p_version_number,
    'Prompt version template'
  ) INTO v_secret_id;

  INSERT INTO private.prompt_versions(prompt_id, created_by, version_number, label, variables, vault_secret_id)
  VALUES (p_prompt_id, NULL, p_version_number, p_label, p_variable_schema, v_secret_id)
  RETURNING private.prompt_versions.id, private.prompt_versions.vault_secret_id
  INTO v_version_id, v_secret_id;

  RETURN QUERY SELECT v_version_id, v_secret_id;
END $$;

-- Only service_role may call this; never exposed to anon/authenticated directly
REVOKE ALL ON FUNCTION private.create_prompt_version_with_vault_service FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.create_prompt_version_with_vault_service TO service_role;

-- Allow prompt_versions.created_by to be null for API-key-created versions
ALTER TABLE private.prompt_versions ALTER COLUMN created_by DROP NOT NULL;
