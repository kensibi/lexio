-- Manual SQL assertions for 20261130120000_close_private_schema_exposure.sql.
-- Run against a LOCAL database only (never the remote project), after emulating production's
-- access state (see docs/operations.md "Checking client access to the private schema"):
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/manual/private_schema_exposure.sql
-- Everything runs in one transaction that is rolled back. Any failed assertion raises; success ends
-- with "ALL PRIVATE-SCHEMA ASSERTIONS PASSED".
--
-- The point of this script: a signed-in user (role authenticated, JWT claim = org A) and an anonymous
-- caller must not be able to read org B's data, or change anything, by calling the database API
-- directly, whatever the row level security policies say.

BEGIN;

-- try_as: run one single-value query as <role> with JWT claims for <org>; returns 'denied' on a
-- permission error, otherwise 'rows=<n>' (the query must return one bigint, e.g. count(*)).
CREATE FUNCTION pg_temp.try_as(p_role text, p_org uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    CASE WHEN p_org IS NULL THEN '{}'
         ELSE jsonb_build_object('role', p_role, 'app_metadata', jsonb_build_object('organisation_id', p_org))::text END,
    true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql INTO n;
    RESET ROLE;
    RETURN 'rows=' || coalesce(n, 0);
  EXCEPTION WHEN insufficient_privilege THEN
    RESET ROLE;
    RETURN 'denied';
  END;
END $$;

DO $$
DECLARE
  org_a uuid; org_b uuid; user_a uuid; user_b uuid;
  p_b uuid; secret_b uuid; v_b uuid;
  rel record; res text; n int; leaked text := '';
BEGIN
  -- ---------------------------------------------------------------- fixtures (as the superuser)
  INSERT INTO private.organisations (name, slug) VALUES ('Org A', 'exposure-a') RETURNING id INTO org_a;
  INSERT INTO private.organisations (name, slug) VALUES ('Org B', 'exposure-b') RETURNING id INTO org_b;
  INSERT INTO private.users (organisation_id, supabase_auth_id, email) VALUES (org_a, gen_random_uuid(), 'a@exposure.test') RETURNING id INTO user_a;
  INSERT INTO private.users (organisation_id, supabase_auth_id, email) VALUES (org_b, gen_random_uuid(), 'b@exposure.test') RETURNING id INTO user_b;
  INSERT INTO private.prompts (organisation_id, slug, name) VALUES (org_b, 'secret-prompt', 'B only') RETURNING id INTO p_b;
  SELECT vault.create_secret('ORG B SECRET TEMPLATE TEXT', 'exposure_tpl_b', 'test') INTO secret_b;
  INSERT INTO private.prompt_versions (prompt_id, version_number, vault_secret_id, is_stable)
    VALUES (p_b, 1, secret_b, true) RETURNING id INTO v_b;
  INSERT INTO private.api_keys (organisation_id, created_by, name, key_prefix, key_hash)
    VALUES (org_a, user_a, 'a-key', 'lx_live_aa12', repeat('a', 64)),
           (org_b, user_b, 'b-key', 'lx_live_bb34', repeat('b', 64));
  INSERT INTO private.notifications (recipient_email, type, template_key) VALUES ('victim@org-b.test', 'health_check.report', 'health_check_report');
  INSERT INTO private.sdk_invocations (org_id, slug, status_code) VALUES (org_b, 'secret-prompt', 200);

  -- ---------------------------------------------------------------- 1. no client role can read ANY private relation
  FOR rel IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'private' AND c.relkind IN ('r', 'v', 'm', 'p') ORDER BY c.relname
  LOOP
    res := pg_temp.try_as('authenticated', org_a, format('SELECT count(*) FROM private.%I', rel.relname));
    IF res <> 'denied' THEN leaked := leaked || format(' authenticated->private.%s (%s);', rel.relname, res); END IF;
    res := pg_temp.try_as('anon', NULL, format('SELECT count(*) FROM private.%I', rel.relname));
    IF res <> 'denied' THEN leaked := leaked || format(' anon->private.%s (%s);', rel.relname, res); END IF;
  END LOOP;
  ASSERT leaked = '', 'client roles can still read private relations:' || leaked;
  RAISE NOTICE 'ok: no client role can read any relation in private';

  -- the headline cases, stated explicitly
  ASSERT pg_temp.try_as('authenticated', org_a, 'SELECT count(*) FROM private.prompt_versions_with_template') = 'denied',
    'decrypted prompt templates must not be readable by a signed-in user';
  ASSERT pg_temp.try_as('authenticated', org_a, 'SELECT count(*) FROM private.notifications') = 'denied',
    'notifications (recipient emails) must not be readable by a signed-in user';
  ASSERT pg_temp.try_as('authenticated', org_a, 'SELECT count(*) FROM private.sdk_invocations') = 'denied',
    'sdk_invocations must not be readable by a signed-in user';
  ASSERT pg_temp.try_as('authenticated', org_a, 'SELECT count(*) FROM private.api_keys') = 'denied',
    'even their own org''s key hashes must not be readable directly (any role, incl. viewers)';

  -- ---------------------------------------------------------------- 2. no client role can write anywhere in private
  FOR rel IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'private' AND c.relkind IN ('r', 'p')
  LOOP
    ASSERT NOT has_table_privilege('authenticated', format('private.%I', rel.relname)::regclass, 'INSERT,UPDATE,DELETE,TRUNCATE'),
      format('authenticated can write private.%s', rel.relname);
    ASSERT NOT has_table_privilege('anon', format('private.%I', rel.relname)::regclass, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
      format('anon has access to private.%s', rel.relname);
  END LOOP;
  RAISE NOTICE 'ok: no client write access';

  -- ---------------------------------------------------------------- 3. functions that must not be callable by client roles
  -- public.promote_prompt_version_atomic had no authentication or org check at all.
  ASSERT pg_temp.try_as('anon', NULL,
    format('SELECT count(*) FROM (SELECT public.promote_prompt_version_atomic(%L::uuid, %L::uuid)) s', p_b, v_b)) = 'denied',
    'anonymous callers must not be able to change which version of any prompt is live';
  ASSERT pg_temp.try_as('authenticated', org_a,
    format('SELECT count(*) FROM (SELECT public.promote_prompt_version_atomic(%L::uuid, %L::uuid)) s', p_b, v_b)) = 'denied',
    'a signed-in user of org A must not be able to promote a version of org B''s prompt';
  FOR rel IN
    SELECT p.oid::regprocedure::text AS sig FROM pg_proc p
    WHERE p.oid IN (
      'public.promote_prompt_version_atomic(uuid,uuid)'::regprocedure,
      'private.byok_find_secret_id(text)'::regprocedure,
      'private.validate_comparison_access(uuid,uuid)'::regprocedure,
      'private.write_audit(text,text,text,jsonb,jsonb)'::regprocedure)
  LOOP
    ASSERT NOT has_function_privilege('anon', rel.sig, 'EXECUTE'), format('anon can execute %s', rel.sig);
    ASSERT NOT has_function_privilege('authenticated', rel.sig, 'EXECUTE'), format('authenticated can execute %s', rel.sig);
    ASSERT NOT EXISTS (SELECT 1 FROM pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a
                       WHERE p2.oid = rel.sig::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
      format('PUBLIC can execute %s', rel.sig);
  END LOOP;
  RAISE NOTICE 'ok: privileged helper functions are closed to client roles';

  -- ---------------------------------------------------------------- 4. what must keep working
  -- the backend (service role) still reads decrypted templates, finds BYOK secrets and writes notifications
  ASSERT pg_temp.try_as('service_role', NULL, 'SELECT count(*) FROM private.prompt_versions_with_template') = 'rows=1',
    'the backend must still read prompt templates through the view';
  ASSERT pg_temp.try_as('service_role', NULL, 'SELECT count(*) FROM private.notifications') = 'rows=1', 'service role reads notifications';
  ASSERT pg_temp.try_as('service_role', NULL, 'SELECT count(*) FROM private.sdk_invocations') = 'rows=1', 'service role reads sdk_invocations';
  ASSERT pg_temp.try_as('service_role', NULL, 'SELECT count(*) FROM (SELECT private.byok_find_secret_id(''exposure_tpl_b'')) s') = 'rows=1',
    'the backend must still look up BYOK secrets';
  -- signed-in users still get their own org's data through the api views (which run as their owner)
  ASSERT pg_temp.try_as('authenticated', org_a, 'SELECT count(*) FROM api.my_api_keys') = 'rows=1',
    'the dashboard must still read its own keys through api.my_api_keys';
  ASSERT pg_temp.try_as('authenticated', org_b, 'SELECT count(*) FROM api.my_api_keys') = 'rows=1',
    'and org B sees only its own';
  -- the user-path RPC the backend and dashboard rely on stays executable by signed-in users
  ASSERT has_function_privilege('authenticated', 'private.create_prompt_version_with_vault(uuid,integer,text,text,jsonb)', 'EXECUTE'),
    'signed-in users must keep EXECUTE on create_prompt_version_with_vault';
  ASSERT NOT has_function_privilege('anon', 'private.create_prompt_version_with_vault(uuid,integer,text,text,jsonb)', 'EXECUTE'),
    'anon must not execute create_prompt_version_with_vault';
  RAISE NOTICE 'ok: service role and the api views still work';

  -- ---------------------------------------------------------------- 5. defence in depth
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'private.notifications'::regclass), 'row level security on notifications';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'private.sdk_invocations'::regclass), 'row level security on sdk_invocations';
  -- new objects created by the migration owner must not be readable by clients by default
  SET LOCAL ROLE postgres;
  CREATE TABLE private._default_acl_probe (id int);
  RESET ROLE;
  ASSERT NOT has_table_privilege('authenticated', 'private._default_acl_probe', 'SELECT'),
    'a table created later in private must not inherit client access';
  ASSERT NOT has_table_privilege('anon', 'private._default_acl_probe', 'SELECT'), 'nor for anon';
  ASSERT has_table_privilege('service_role', 'private._default_acl_probe', 'SELECT'), 'but service_role keeps default access';
  RAISE NOTICE 'ok: row level security and default privileges';

  RAISE NOTICE 'ALL PRIVATE-SCHEMA ASSERTIONS PASSED';
END
$$;

ROLLBACK;
