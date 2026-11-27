-- Archive of prod-only migration history rows removed by the 2026-11 history repair (deploy-production.yml).
-- Source: supabase_migrations.schema_migrations on project onrhakwmnrvaushraxfv, read-only export 2026-11-27.
-- Their DB effects already exist in prod. Reference only; do not apply.

-- ===== version 20260617205316  name deepseek_provider =====
-- Add DeepSeek as a first-class provider

-- ── 1. Extend model_configurations provider constraint ────────────────────────
ALTER TABLE private.model_configurations
  DROP CONSTRAINT IF EXISTS model_configurations_provider_valid;

ALTER TABLE private.model_configurations
  ADD CONSTRAINT model_configurations_provider_valid CHECK (
    provider IN ('anthropic', 'openai', 'google', 'openrouter', 'self-hosted', 'deepseek')
  );

-- ── 2. Extend api_keys byok_provider constraint ───────────────────────────────
ALTER TABLE private.api_keys
  DROP CONSTRAINT IF EXISTS api_keys_byok_provider_valid;

ALTER TABLE private.api_keys
  ADD CONSTRAINT api_keys_byok_provider_valid CHECK (
    byok_provider IS NULL OR byok_provider IN ('anthropic', 'openai', 'google', 'openrouter', 'self-hosted', 'deepseek')
  );

-- ── 3. Seed DeepSeek models ───────────────────────────────────────────────────
INSERT INTO private.model_configurations (
  model_id, provider, display_name,
  invocation_url,
  auth_header_name, auth_header_prefix,
  request_format,
  response_output_path, response_input_tokens_path, response_output_tokens_path,
  input_cost_per_1k, output_cost_per_1k,
  context_window, max_output_tokens,
  supports_system_prompt, supports_streaming,
  is_active
) VALUES
  (
    'deepseek-chat',
    'deepseek',
    'DeepSeek V3',
    'https://api.deepseek.com/v1/chat/completions',
    'Authorization', 'Bearer',
    'openai_chat',
    'choices.0.message.content',
    'usage.prompt_tokens',
    'usage.completion_tokens',
    0.00014, 0.00028,
    65536, 8192,
    true, true,
    true
  ),
  (
    'deepseek-reasoner',
    'deepseek',
    'DeepSeek R1',
    'https://api.deepseek.com/v1/chat/completions',
    'Authorization', 'Bearer',
    'openai_chat',
    'choices.0.message.content',
    'usage.prompt_tokens',
    'usage.completion_tokens',
    0.00055, 0.00219,
    65536, 8192,
    true, true,
    true
  )
ON CONFLICT DO NOTHING;

-- ===== version 20260619181138  name auth_hooks_postgres =====

-- 1. Trigger function: fires on new auth.users INSERT to provision org + user record
CREATE OR REPLACE FUNCTION private.handle_new_auth_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_org_id  uuid;
  v_slug    text;
  v_domain  text;
BEGIN
  -- Derive slug from email domain
  v_domain := split_part(NEW.email, '@', 2);
  v_slug   := regexp_replace(
                regexp_replace(v_domain, '\.[^.]+$', ''),
                '[^a-z0-9]', '-', 'g'
              ) || '-' || left(NEW.id::text, 8);

  -- Create organisation
  INSERT INTO private.organisations (
    name, slug, plan,
    monthly_token_limit, token_overage_hard_cap,
    platform_invocations_per_month, platform_invocation_hard_cap
  )
  VALUES (
    COALESCE(NEW.raw_user_meta_data->>'organisation_name', v_slug),
    v_slug, 'free',
    500000, false,
    50, false
  )
  RETURNING id INTO v_org_id;

  -- Create user record
  INSERT INTO private.users (
    supabase_auth_id, organisation_id, email, display_name, role
  )
  VALUES (
    NEW.id,
    v_org_id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    'owner'
  );

  -- Stamp app_metadata so JWT claims are correct on first login
  NEW.raw_app_meta_data := COALESCE(NEW.raw_app_meta_data, '{}'::jsonb)
    || jsonb_build_object('organisation_id', v_org_id, 'org_role', 'owner');

  RETURN NEW;
END;
$$;

-- Attach trigger BEFORE INSERT so we can modify the row (stamp app_metadata)
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  BEFORE INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.handle_new_auth_user();

-- 2. Custom Access Token hook function (Postgres hook — free plan compatible)
-- Reads org claims from app_metadata and injects them into the JWT.
CREATE OR REPLACE FUNCTION private.custom_access_token_hook(event jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
DECLARE
  v_org_id  text;
  v_role    text;
  claims    jsonb;
BEGIN
  claims    := event->'claims';
  v_org_id  := event->'user_metadata'->'app_metadata'->>'organisation_id';
  v_role    := event->'user_metadata'->'app_metadata'->>'org_role';

  -- Fallback: read directly from auth.users if not in event payload
  IF v_org_id IS NULL THEN
    SELECT
      raw_app_meta_data->>'organisation_id',
      raw_app_meta_data->>'org_role'
    INTO v_org_id, v_role
    FROM auth.users
    WHERE id = (event->>'user_id')::uuid;
  END IF;

  IF v_org_id IS NOT NULL THEN
    claims := claims
      || jsonb_build_object('organisation_id', v_org_id)
      || jsonb_build_object('org_role', COALESCE(v_role, 'member'));
  END IF;

  RETURN jsonb_build_object('claims', claims);
END;
$$;

-- Grant execute to supabase_auth_admin (required for auth hooks)
GRANT EXECUTE ON FUNCTION private.custom_access_token_hook TO supabase_auth_admin;
REVOKE EXECUTE ON FUNCTION private.custom_access_token_hook FROM PUBLIC, anon, authenticated;


-- ===== version 20260619182330  name byok_supabase_vault =====
-- Revoke all active BYOK provider-credential rows
UPDATE private.api_keys
SET revoked_at = now()
WHERE byok_provider IS NOT NULL
  AND revoked_at IS NULL;

-- Add vault secret reference
ALTER TABLE private.api_keys
  ADD COLUMN IF NOT EXISTS byok_vault_secret_id uuid;

-- Drop old application-layer encryption columns
ALTER TABLE private.api_keys
  DROP COLUMN IF EXISTS byok_encrypted_key,
  DROP COLUMN IF EXISTS byok_key_version;

-- Vault helper functions
CREATE OR REPLACE FUNCTION public.byok_store_secret(p_name text, p_secret text)
RETURNS uuid LANGUAGE sql SECURITY DEFINER
SET search_path = public, vault, pg_temp AS $$
  SELECT vault.create_secret(p_secret, p_name, NULL);
$$;

CREATE OR REPLACE FUNCTION public.byok_update_secret(p_id uuid, p_secret text)
RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = public, vault, pg_temp AS $$
  SELECT vault.update_secret(p_id, p_secret, NULL, NULL);
$$;

CREATE OR REPLACE FUNCTION public.byok_get_secret(p_id uuid)
RETURNS text LANGUAGE sql SECURITY DEFINER
SET search_path = public, vault, pg_temp AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id = p_id;
$$;

CREATE OR REPLACE FUNCTION public.byok_delete_secret(p_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = public, vault, pg_temp AS $$
  DELETE FROM vault.secrets WHERE id = p_id;
$$;

REVOKE EXECUTE ON FUNCTION public.byok_store_secret   FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.byok_update_secret  FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.byok_get_secret     FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.byok_delete_secret  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.byok_store_secret   TO service_role;
GRANT EXECUTE ON FUNCTION public.byok_update_secret  TO service_role;
GRANT EXECUTE ON FUNCTION public.byok_get_secret     TO service_role;
GRANT EXECUTE ON FUNCTION public.byok_delete_secret  TO service_role;


-- ===== version 20260619182843  name api_key_hash_vault =====
ALTER TABLE private.api_keys
  ADD COLUMN IF NOT EXISTS key_vault_id uuid;

ALTER TABLE private.api_keys
  ALTER COLUMN key_hash DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.lx_store_key_hash(p_name text, p_hash text)
RETURNS uuid LANGUAGE sql SECURITY DEFINER
SET search_path = public, vault, pg_temp AS $$
  SELECT vault.create_secret(p_hash, p_name, NULL);
$$;

CREATE OR REPLACE FUNCTION public.lx_get_key_hash(p_id uuid)
RETURNS text LANGUAGE sql SECURITY DEFINER
SET search_path = public, vault, pg_temp AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id = p_id;
$$;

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


-- ===== version 20260622211829  name sdk_invocations_early_access =====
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

-- ===== version 20260622211840  name sdk_manage_fixes =====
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

-- ===== version 20260626054208  name notifications_fix =====
CREATE TABLE private.notifications (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id    uuid REFERENCES private.organisations(id),
  recipient_user_id  uuid REFERENCES private.users(id),
  recipient_email    varchar(320) NOT NULL,
  type               varchar(80)  NOT NULL,
  channel            varchar(20)  NOT NULL DEFAULT 'email',
  status             varchar(20)  NOT NULL DEFAULT 'pending',
  subject            text,
  template_key       varchar(120) NOT NULL,
  payload            jsonb        NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key         text,
  attempts           integer     NOT NULL DEFAULT 0,
  scheduled_at       timestamptz NOT NULL DEFAULT now(),
  sent_at            timestamptz,
  failed_at          timestamptz,
  last_attempt_at    timestamptz,
  provider           varchar(50),
  provider_message_id text,
  error_message      text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT notifications_channel_valid CHECK (channel IN ('email')),
  CONSTRAINT notifications_status_valid CHECK (status IN ('pending','sending','sent','failed','canceled')),
  CONSTRAINT notifications_type_valid CHECK (
    type IN (
      'registration.successful',
      'password.reset',
      'evaluation.result'
    )
  )
);

CREATE UNIQUE INDEX notifications_dedupe_active_idx
  ON private.notifications (dedupe_key)
  WHERE dedupe_key IS NOT NULL
    AND status IN ('pending','sending','sent');

CREATE INDEX notifications_pending_idx
  ON private.notifications (scheduled_at, created_at)
  WHERE status = 'pending';

CREATE INDEX notifications_org_created_idx
  ON private.notifications (organisation_id, created_at DESC);

CREATE TRIGGER notifications_updated_at
  BEFORE UPDATE ON private.notifications
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE OR REPLACE VIEW api.my_notifications AS
SELECT
  id,
  type,
  channel,
  status,
  subject,
  template_key,
  payload,
  scheduled_at,
  sent_at,
  failed_at,
  error_message,
  created_at
FROM private.notifications
WHERE organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid;

