-- Close direct client access to the private schema.
--
-- Found by auditing production access with read-only catalog queries (2026-11-30):
--
--   * The REST API exposes the `private` schema (pgrst.db_schemas = public, private, api) and the
--     `authenticated` role (every signed-in user of any organisation) had USAGE on it and SELECT on
--     every table and view in it, through a default privilege on schema private.
--   * private.prompt_versions_with_template (decrypts prompt templates from the Vault) has no
--     organisation filter and runs with its owner's rights, which bypass row level security: any
--     signed-in user could read every organisation's decrypted prompt text.
--   * private.notifications (recipient emails) and private.sdk_invocations had row level security OFF.
--   * Other tables were protected by org-scoped policies, but the policies do not look at the role,
--     so even a viewer could read their own organisation's key hashes and webhook signing secrets.
--   * public.promote_prompt_version_atomic(prompt_id, version_id) is SECURITY DEFINER with no
--     authentication or organisation check and was executable by `anon`: anyone holding the public
--     project key and a prompt's id could change which version of any organisation's prompt is live.
--   * private.byok_find_secret_id, private.validate_comparison_access(uuid, uuid) and
--     private.write_audit were executable by signed-in users (a Vault-id lookup, an org-membership
--     oracle, and a way to forge audit entries).
--
-- The dashboard never reads `private` directly (it reads the org-scoped `api` views, which run as
-- their owner, and calls SECURITY DEFINER functions), and the backend uses the service role, which
-- keeps all of its access. So the fix is to take direct access away from the client roles:
-- table access is the control, not row level security alone.
--
-- Deliberately NOT changed: the view stays a definer view (making it security_invoker would stop the
-- backend reading prompts, because only the owner can read the Vault); trigger helpers such as
-- private.handle_new_auth_user (cannot be called directly, and a mistake there would break sign-up).
--
-- Ordering: this timestamp sorts after 20261130110000_promotions.sql (the promote/rollback change,
-- already deployed). The deploy pipeline refuses a migration older than the newest one already
-- applied, so a migration must always carry a timestamp later than everything on main.

-- 1. Objects that already exist -------------------------------------------------------------------
REVOKE ALL ON ALL TABLES    IN SCHEMA private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA private FROM PUBLIC, anon, authenticated;

-- 2. Objects created later: no client access unless a migration grants it on purpose --------------
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private REVOKE ALL ON TABLES    FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;

-- 3. Row level security on the two tables that had none (the service role bypasses it) -------------
ALTER TABLE private.notifications   ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.sdk_invocations ENABLE ROW LEVEL SECURITY;

-- 4. Functions -------------------------------------------------------------------------------------
DO $$
DECLARE
  sig text;
BEGIN
  -- Backend (service role) only.
  FOREACH sig IN ARRAY ARRAY[
    'public.promote_prompt_version_atomic(uuid,uuid)',
    'private.byok_find_secret_id(text)',
    'private.validate_comparison_access(uuid,uuid)',
    'private.write_audit(text,text,text,jsonb,jsonb)'
  ] LOOP
    IF to_regprocedure(sig) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', sig);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', sig);
    END IF;
  END LOOP;

  -- Signed-in users only (never anonymous): the helpers the user-path RPCs rely on.
  FOREACH sig IN ARRAY ARRAY[
    'private.create_prompt_version_with_vault(uuid,integer,text,text,jsonb)',
    'private.current_org_id()',
    'private.current_actor_user_id()'
  ] LOOP
    IF to_regprocedure(sig) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', sig);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', sig);
    END IF;
  END LOOP;
END;
$$;
