-- Migration B: lexio_worker role + SECURITY DEFINER write functions
-- Implements: docs/migration-rls-security-hardening.md §4, Migration B
--
-- lexio_worker: used by the Python background job worker.
--   Narrow grants only — cannot touch organisations, users, api_keys, prompts, prompt_versions.
--
-- api.* SECURITY DEFINER functions: used by the Python app for user-authenticated writes.
--   Each function extracts organisation_id from auth.jwt() — the Python app never passes it.

-- ── lexio_worker role ─────────────────────────────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'lexio_worker') THEN
    CREATE ROLE lexio_worker NOLOGIN;
  END IF;
END;
$$;

GRANT SELECT, INSERT, UPDATE ON private.comparison_results  TO lexio_worker;
GRANT SELECT, INSERT         ON private.eval_token_usage    TO lexio_worker;
GRANT SELECT, INSERT         ON private.token_usage         TO lexio_worker;
GRANT SELECT, UPDATE         ON private.comparisons         TO lexio_worker;
GRANT SELECT, UPDATE         ON private.test_runs           TO lexio_worker;
GRANT SELECT                 ON private.model_configurations TO lexio_worker;
GRANT SELECT                 ON private.webhooks            TO lexio_worker;
GRANT INSERT                 ON private.webhook_deliveries  TO lexio_worker;
GRANT SELECT                 ON private.audit_log           TO lexio_worker;

-- ── Helper: extract org_id from JWT (raises if missing) ───────────────────────

CREATE OR REPLACE FUNCTION private.current_org_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = private, public, pg_temp AS $$
  SELECT (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid;
$$;

CREATE OR REPLACE FUNCTION private.current_actor_user_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = private, public, pg_temp AS $$
  SELECT (auth.jwt() ->> 'sub')::uuid;
$$;

-- ── Helper: insert audit log row ──────────────────────────────────────────────

CREATE OR REPLACE FUNCTION private.write_audit(
  p_action     text,
  p_table      text,
  p_record_id  text,
  p_old        jsonb DEFAULT NULL,
  p_new        jsonb DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = private, public, pg_temp AS $$
BEGIN
  INSERT INTO private.audit_log (
    organisation_id, actor_user_id, action, table_name, record_id, old_values, new_values
  ) VALUES (
    private.current_org_id(),
    private.current_actor_user_id(),
    p_action, p_table, p_record_id, p_old, p_new
  );
END;
$$;

-- ── Prompt management ─────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION api.create_prompt(p_slug text, p_name text, p_description text DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'api', 'public', 'pg_temp'
AS $$
DECLARE
  v_org_id    uuid;
  v_user_id   uuid;
  v_prompt_id uuid;
BEGIN
  v_org_id := private.current_org_id();
  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'Missing organisation_id in token';
  END IF;

  SELECT id INTO v_user_id FROM private.users WHERE supabase_auth_id = auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'User record not found';
  END IF;

  INSERT INTO private.prompts (organisation_id, created_by, slug, name, description)
  VALUES (v_org_id, v_user_id, p_slug, p_name, p_description)
  RETURNING id INTO v_prompt_id;

  PERFORM private.write_audit('prompt.created', 'prompts', v_prompt_id::text,
    NULL, jsonb_build_object('slug', p_slug, 'name', p_name));

  RETURN v_prompt_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION api.create_prompt FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION api.create_prompt TO authenticated;

CREATE OR REPLACE FUNCTION api.update_prompt(
  p_id          uuid,
  p_name        text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_tags        text[] DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = private, api, public, pg_temp AS $$
DECLARE
  v_org_id uuid;
BEGIN
  v_org_id := private.current_org_id();
  IF v_org_id IS NULL THEN RAISE EXCEPTION 'Missing organisation_id in token'; END IF;

  UPDATE private.prompts SET
    name        = COALESCE(p_name, name),
    description = COALESCE(p_description, description),
    tags        = COALESCE(p_tags, tags)
  WHERE id = p_id AND organisation_id = v_org_id AND deleted_at IS NULL;

  IF NOT FOUND THEN RAISE EXCEPTION 'Prompt not found or access denied'; END IF;

  PERFORM private.write_audit('prompt.updated', 'prompts', p_id::text,
    NULL, jsonb_build_object('name', p_name, 'description', p_description, 'tags', p_tags));
END;
$$;

REVOKE EXECUTE ON FUNCTION api.update_prompt FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION api.update_prompt TO authenticated;

CREATE OR REPLACE FUNCTION api.delete_prompt(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = private, api, public, pg_temp AS $$
DECLARE
  v_org_id uuid;
BEGIN
  v_org_id := private.current_org_id();
  IF v_org_id IS NULL THEN RAISE EXCEPTION 'Missing organisation_id in token'; END IF;

  UPDATE private.prompts SET deleted_at = now()
  WHERE id = p_id AND organisation_id = v_org_id AND deleted_at IS NULL;

  IF NOT FOUND THEN RAISE EXCEPTION 'Prompt not found or access denied'; END IF;

  PERFORM private.write_audit('prompt.deleted', 'prompts', p_id::text, NULL, NULL);
END;
$$;

REVOKE EXECUTE ON FUNCTION api.delete_prompt FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION api.delete_prompt TO authenticated;

CREATE OR REPLACE FUNCTION api.restore_prompt(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = private, api, public, pg_temp AS $$
DECLARE
  v_org_id uuid;
BEGIN
  v_org_id := private.current_org_id();
  IF v_org_id IS NULL THEN RAISE EXCEPTION 'Missing organisation_id in token'; END IF;

  UPDATE private.prompts SET deleted_at = NULL
  WHERE id = p_id AND organisation_id = v_org_id AND deleted_at IS NOT NULL;

  IF NOT FOUND THEN RAISE EXCEPTION 'Prompt not found or access denied'; END IF;

  PERFORM private.write_audit('prompt.restored', 'prompts', p_id::text, NULL, NULL);
END;
$$;

REVOKE EXECUTE ON FUNCTION api.restore_prompt FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION api.restore_prompt TO authenticated;

-- ── Version management ────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION api.create_prompt_version(
  p_prompt_id            uuid,
  p_system_prompt        text    DEFAULT NULL,
  p_user_prompt_template text    DEFAULT NULL,
  p_label                text    DEFAULT NULL,
  p_variables            jsonb   DEFAULT NULL,
  p_change_note          text    DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = private, api, public, pg_temp AS $$
DECLARE
  v_org_id     uuid;
  v_version_id uuid;
  v_next_num   integer;
BEGIN
  v_org_id := private.current_org_id();
  IF v_org_id IS NULL THEN RAISE EXCEPTION 'Missing organisation_id in token'; END IF;

  -- Verify ownership
  IF NOT EXISTS (
    SELECT 1 FROM private.prompts
    WHERE id = p_prompt_id AND organisation_id = v_org_id AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Prompt not found or access denied';
  END IF;

  SELECT COALESCE(MAX(version_number), 0) + 1
  INTO v_next_num
  FROM private.prompt_versions WHERE prompt_id = p_prompt_id;

  INSERT INTO private.prompt_versions (
    prompt_id, version_number, system_prompt, user_prompt_template,
    label, variables, change_note
  ) VALUES (
    p_prompt_id, v_next_num, p_system_prompt, p_user_prompt_template,
    p_label, p_variables, p_change_note
  ) RETURNING id INTO v_version_id;

  PERFORM private.write_audit('prompt_version.created', 'prompt_versions', v_version_id::text,
    NULL, jsonb_build_object('prompt_id', p_prompt_id, 'version_number', v_next_num, 'label', p_label));

  RETURN v_version_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION api.create_prompt_version FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION api.create_prompt_version TO authenticated;

CREATE OR REPLACE FUNCTION api.promote_version(p_version_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = private, api, public, pg_temp AS $$
DECLARE
  v_org_id    uuid;
  v_prompt_id uuid;
BEGIN
  v_org_id := private.current_org_id();
  IF v_org_id IS NULL THEN RAISE EXCEPTION 'Missing organisation_id in token'; END IF;

  SELECT pv.prompt_id INTO v_prompt_id
  FROM private.prompt_versions pv
  JOIN private.prompts p ON p.id = pv.prompt_id
  WHERE pv.id = p_version_id AND p.organisation_id = v_org_id AND p.deleted_at IS NULL;

  IF v_prompt_id IS NULL THEN RAISE EXCEPTION 'Version not found or access denied'; END IF;

  UPDATE private.prompt_versions SET is_stable = false WHERE prompt_id = v_prompt_id;
  UPDATE private.prompt_versions SET is_stable = true  WHERE id = p_version_id;

  PERFORM private.write_audit('prompt_version.promoted', 'prompt_versions', p_version_id::text,
    NULL, jsonb_build_object('prompt_id', v_prompt_id));
END;
$$;

REVOKE EXECUTE ON FUNCTION api.promote_version FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION api.promote_version TO authenticated;

-- ── Team management ───────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION api.update_member_role(
  p_user_supabase_id uuid,
  p_new_role         text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = private, api, public, pg_temp AS $$
DECLARE
  v_org_id  uuid;
  v_old_role text;
  v_user_id  uuid;
BEGIN
  v_org_id := private.current_org_id();
  IF v_org_id IS NULL THEN RAISE EXCEPTION 'Missing organisation_id in token'; END IF;

  IF p_new_role NOT IN ('owner', 'admin', 'member', 'viewer') THEN
    RAISE EXCEPTION 'Invalid role: %', p_new_role;
  END IF;

  SELECT id, role INTO v_user_id, v_old_role
  FROM private.users
  WHERE supabase_auth_id = p_user_supabase_id AND organisation_id = v_org_id AND deleted_at IS NULL;

  IF v_user_id IS NULL THEN RAISE EXCEPTION 'User not found in organisation'; END IF;

  UPDATE private.users SET role = p_new_role
  WHERE id = v_user_id;

  PERFORM private.write_audit('user.role_changed', 'users', v_user_id::text,
    jsonb_build_object('role', v_old_role),
    jsonb_build_object('role', p_new_role));
END;
$$;

REVOKE EXECUTE ON FUNCTION api.update_member_role FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION api.update_member_role TO authenticated;

CREATE OR REPLACE FUNCTION api.remove_member(p_user_supabase_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = private, api, public, pg_temp AS $$
DECLARE
  v_org_id uuid;
  v_user_id uuid;
BEGIN
  v_org_id := private.current_org_id();
  IF v_org_id IS NULL THEN RAISE EXCEPTION 'Missing organisation_id in token'; END IF;

  SELECT id INTO v_user_id
  FROM private.users
  WHERE supabase_auth_id = p_user_supabase_id AND organisation_id = v_org_id AND deleted_at IS NULL;

  IF v_user_id IS NULL THEN RAISE EXCEPTION 'User not found in organisation'; END IF;

  -- Revoke all API keys created by this user
  UPDATE private.api_keys SET revoked_at = now()
  WHERE created_by = v_user_id AND revoked_at IS NULL;

  -- Soft-delete the user record
  UPDATE private.users SET deleted_at = now() WHERE id = v_user_id;

  PERFORM private.write_audit('user.removed', 'users', v_user_id::text, NULL, NULL);
END;
$$;

REVOKE EXECUTE ON FUNCTION api.remove_member FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION api.remove_member TO authenticated;

-- ── API key management ────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION api.revoke_api_key(p_key_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = private, api, public, pg_temp AS $$
DECLARE
  v_org_id uuid;
BEGIN
  v_org_id := private.current_org_id();
  IF v_org_id IS NULL THEN RAISE EXCEPTION 'Missing organisation_id in token'; END IF;

  UPDATE private.api_keys SET revoked_at = now()
  WHERE id = p_key_id AND organisation_id = v_org_id AND revoked_at IS NULL;

  IF NOT FOUND THEN RAISE EXCEPTION 'API key not found or already revoked'; END IF;

  PERFORM private.write_audit('api_key.revoked', 'api_keys', p_key_id::text, NULL, NULL);
END;
$$;

REVOKE EXECUTE ON FUNCTION api.revoke_api_key FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION api.revoke_api_key TO authenticated;

-- ── Feedback ──────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION api.record_feedback(
  p_result_id  uuid,
  p_event_type text,
  p_rating     integer DEFAULT NULL,
  p_comment    text    DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = private, api, public, pg_temp AS $$
DECLARE
  v_org_id    uuid;
  v_event_id  uuid;
BEGIN
  v_org_id := private.current_org_id();
  IF v_org_id IS NULL THEN RAISE EXCEPTION 'Missing organisation_id in token'; END IF;

  -- Verify result belongs to org
  IF NOT EXISTS (
    SELECT 1 FROM private.comparison_results cr
    JOIN private.comparisons c ON c.id = cr.comparison_id
    WHERE cr.id = p_result_id AND c.organisation_id = v_org_id
  ) THEN
    RAISE EXCEPTION 'Result not found or access denied';
  END IF;

  INSERT INTO private.suggestion_events (suggestion_id, event_type, user_id)
  VALUES (p_result_id, p_event_type, private.current_actor_user_id())
  RETURNING id INTO v_event_id;

  RETURN v_event_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION api.record_feedback FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION api.record_feedback TO authenticated;
