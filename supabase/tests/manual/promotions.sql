-- Manual SQL assertions for 20261130110000_promotions.sql.
-- Run against a LOCAL database only (never the remote project):
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/manual/promotions.sql
-- Everything runs in one transaction that is rolled back, so nothing is left behind.
-- Any failed assertion raises an exception; success ends with "ALL PROMOTION ASSERTIONS PASSED".

BEGIN;

DO $$
DECLARE
  org_a uuid; org_b uuid; user_a uuid;
  p_a uuid; p_b uuid;
  v1 uuid; v2 uuid; v3 uuid; vb1 uuid;
  r jsonb; n int; live_num int; sqlstate_got text; detail_got text;
BEGIN
  -- ---------------------------------------------------------------- fixtures
  INSERT INTO private.organisations (name, slug) VALUES ('Org A', 'org-a-test') RETURNING id INTO org_a;
  INSERT INTO private.organisations (name, slug) VALUES ('Org B', 'org-b-test') RETURNING id INTO org_b;
  INSERT INTO private.users (organisation_id, supabase_auth_id, email)
    VALUES (org_a, gen_random_uuid(), 'a@example.test') RETURNING id INTO user_a;
  INSERT INTO private.prompts (organisation_id, slug, name, created_by) VALUES (org_a, 'greet', 'Greet', user_a) RETURNING id INTO p_a;
  INSERT INTO private.prompts (organisation_id, slug, name, created_by) VALUES (org_b, 'other', 'Other', NULL) RETURNING id INTO p_b;
  INSERT INTO private.prompt_versions (prompt_id, version_number) VALUES (p_a, 1) RETURNING id INTO v1;
  INSERT INTO private.prompt_versions (prompt_id, version_number) VALUES (p_a, 2) RETURNING id INTO v2;
  INSERT INTO private.prompt_versions (prompt_id, version_number) VALUES (p_a, 3) RETURNING id INTO v3;
  INSERT INTO private.prompt_versions (prompt_id, version_number) VALUES (p_b, 1) RETURNING id INTO vb1;

  -- ------------------------------------------------- 1. promote v1 (no live yet)
  r := private.promote_version_for_org(org_a, p_a, v1, 'api_key', 'key-1', NULL, 'req-1', NULL, false);
  ASSERT (r->>'changed')::boolean AND r->>'action' = 'promote', 'promote v1 should change';
  ASSERT r->'from' IS NULL OR r->'from' = 'null'::jsonb, 'first promotion has no from';
  ASSERT (r->'to'->>'version_number')::int = 1, 'to is v1';
  SELECT version_number INTO live_num FROM private.prompt_versions WHERE prompt_id = p_a AND is_stable;
  ASSERT live_num = 1, 'v1 is live';
  RAISE NOTICE 'ok: promote first version';

  -- ------------------------------------------------------- 2. promote v2 over v1
  r := private.promote_version_for_org(org_a, p_a, v2, 'api_key', 'key-1', NULL, 'req-2', 1, false);
  ASSERT (r->>'changed')::boolean, 'promote v2 should change';
  ASSERT (r->'from'->>'version_number')::int = 1 AND (r->'to'->>'version_number')::int = 2, 'from 1 to 2';
  SELECT count(*) INTO n FROM private.prompt_versions WHERE prompt_id = p_a AND is_stable;
  ASSERT n = 1, 'exactly one live version';
  SELECT count(*) INTO n FROM private.promotion_events WHERE prompt_id = p_a;
  ASSERT n = 2, 'two events so far';
  ASSERT (SELECT request_id FROM private.promotion_events WHERE prompt_id = p_a ORDER BY seq DESC LIMIT 1) = 'req-2', 'request id recorded';
  RAISE NOTICE 'ok: promote with matching expected_current_version';

  -- -------------------------------------------------- 3. promote already-live v2
  r := private.promote_version_for_org(org_a, p_a, v2, 'api_key', 'key-1', NULL, 'req-3', NULL, false);
  ASSERT NOT (r->>'changed')::boolean AND (r->>'already_live')::boolean, 'already live is a no-op';
  SELECT count(*) INTO n FROM private.promotion_events WHERE prompt_id = p_a;
  ASSERT n = 2, 'no event for a no-op';
  RAISE NOTICE 'ok: already live is idempotent';

  -- 3b. A retry of a promotion that already happened carries the old expectation (v1) while v2
  -- is now live. The wanted state holds, so it must be a no-op, not a conflict (CI would go red
  -- after a promotion that actually succeeded).
  r := private.promote_version_for_org(org_a, p_a, v2, 'api_key', 'key-1', NULL, 'req-3b', 1, false);
  ASSERT NOT (r->>'changed')::boolean AND (r->>'already_live')::boolean,
    'a retried promotion with a now-stale expectation must report already_live, not conflict';
  SELECT count(*) INTO n FROM private.promotion_events WHERE prompt_id = p_a;
  ASSERT n = 2, 'the retry wrote no event';
  RAISE NOTICE 'ok: retry after success is a no-op';

  -- ------------------------------------------------ 4. stale expected version
  BEGIN
    PERFORM private.promote_version_for_org(org_a, p_a, v3, 'api_key', 'key-1', NULL, 'req-4', 1, false);
    RAISE EXCEPTION 'expected LX409';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS sqlstate_got = RETURNED_SQLSTATE, detail_got = PG_EXCEPTION_DETAIL;
    ASSERT sqlstate_got = 'LX409', format('stale expectation should be LX409, got %s', sqlstate_got);
    ASSERT detail_got = '2', format('detail should carry the live version number, got %s', detail_got);
  END;
  SELECT version_number INTO live_num FROM private.prompt_versions WHERE prompt_id = p_a AND is_stable;
  ASSERT live_num = 2, 'live unchanged after stale expectation';
  RAISE NOTICE 'ok: stale expected_current_version';

  -- ------------------------------------------------------------------ 5. dry run
  r := private.promote_version_for_org(org_a, p_a, v3, 'api_key', 'key-1', NULL, 'req-5', 2, true);
  ASSERT (r->>'dry_run')::boolean AND NOT (r->>'changed')::boolean, 'dry run reports without changing';
  SELECT version_number INTO live_num FROM private.prompt_versions WHERE prompt_id = p_a AND is_stable;
  ASSERT live_num = 2, 'dry run wrote nothing';
  SELECT count(*) INTO n FROM private.promotion_events WHERE prompt_id = p_a;
  ASSERT n = 2, 'dry run wrote no event';
  RAISE NOTICE 'ok: dry run';

  -- --------------------------------------------------------- 6. cross-org access
  BEGIN
    PERFORM private.promote_version_for_org(org_b, p_a, v3, 'api_key', 'key-b', NULL, 'req-6', NULL, false);
    RAISE EXCEPTION 'expected LX404';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS sqlstate_got = RETURNED_SQLSTATE;
    ASSERT sqlstate_got = 'LX404', format('cross-org promote should be LX404, got %s', sqlstate_got);
  END;
  BEGIN
    PERFORM private.rollback_prompt_for_org(org_b, p_a, NULL, 'api_key', 'key-b', NULL, 'req-6', NULL, false);
    RAISE EXCEPTION 'expected LX404';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS sqlstate_got = RETURNED_SQLSTATE;
    ASSERT sqlstate_got = 'LX404', format('cross-org rollback should be LX404, got %s', sqlstate_got);
  END;
  SELECT version_number INTO live_num FROM private.prompt_versions WHERE prompt_id = p_a AND is_stable;
  ASSERT live_num = 2, 'cross-org attempts changed nothing';
  RAISE NOTICE 'ok: cross-org is not found';

  -- a version of another prompt is not a valid target
  BEGIN
    PERFORM private.promote_version_for_org(org_a, p_a, vb1, 'api_key', 'key-1', NULL, 'req-6b', NULL, false);
    RAISE EXCEPTION 'expected LX405';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS sqlstate_got = RETURNED_SQLSTATE;
    ASSERT sqlstate_got = 'LX405', format('foreign version should be LX405, got %s', sqlstate_got);
  END;
  RAISE NOTICE 'ok: foreign version rejected';

  -- ------------------------------------------------------------ 7. rollback (default)
  r := private.rollback_prompt_for_org(org_a, p_a, NULL, 'user', 'user-1', NULL, 'req-7', 2, false);
  ASSERT (r->>'changed')::boolean AND r->>'action' = 'rollback', 'rollback changes';
  ASSERT (r->'from'->>'version_number')::int = 2 AND (r->'to'->>'version_number')::int = 1, 'rolled back 2 -> 1';
  SELECT version_number INTO live_num FROM private.prompt_versions WHERE prompt_id = p_a AND is_stable;
  ASSERT live_num = 1, 'v1 live after rollback';
  ASSERT (SELECT kind FROM private.promotion_events WHERE prompt_id = p_a ORDER BY seq DESC LIMIT 1) = 'rollback', 'rollback event kind';
  RAISE NOTICE 'ok: default rollback';

  -- ------------------------------------------- 8. second rollback must not toggle
  BEGIN
    PERFORM private.rollback_prompt_for_org(org_a, p_a, NULL, 'user', 'user-1', NULL, 'req-8', NULL, false);
    RAISE EXCEPTION 'expected LX410';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS sqlstate_got = RETURNED_SQLSTATE;
    ASSERT sqlstate_got = 'LX410', format('second rollback should be LX410, got %s', sqlstate_got);
  END;
  SELECT version_number INTO live_num FROM private.prompt_versions WHERE prompt_id = p_a AND is_stable;
  ASSERT live_num = 1, 'second rollback changed nothing';
  RAISE NOTICE 'ok: second rollback refused';

  -- ----------------------------------------------- 9. explicit rollback target
  r := private.rollback_prompt_for_org(org_a, p_a, 3, 'user', 'user-1', NULL, 'req-9', NULL, false);
  ASSERT (r->'to'->>'version_number')::int = 3, 'explicit target honoured';
  BEGIN
    PERFORM private.rollback_prompt_for_org(org_a, p_a, 99, 'user', 'user-1', NULL, 'req-9b', NULL, false);
    RAISE EXCEPTION 'expected LX405';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS sqlstate_got = RETURNED_SQLSTATE;
    ASSERT sqlstate_got = 'LX405', format('unknown target version should be LX405, got %s', sqlstate_got);
  END;
  RAISE NOTICE 'ok: explicit rollback target';

  -- ------------------------------ 10. rollback with nothing promoted before
  BEGIN
    PERFORM private.rollback_prompt_for_org(org_b, p_b, NULL, 'user', 'user-1', NULL, 'req-10', NULL, false);
    RAISE EXCEPTION 'expected LX410';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS sqlstate_got = RETURNED_SQLSTATE;
    ASSERT sqlstate_got = 'LX410', format('rollback with no history should be LX410, got %s', sqlstate_got);
  END;
  RAISE NOTICE 'ok: rollback without history';

  -- ------------- 11. previous version deleted: default rollback has no target
  PERFORM private.promote_version_for_org(org_a, p_a, v1, 'api_key', 'key-1', NULL, 'req-11a', NULL, false);   -- live v1 (from 3)
  PERFORM private.promote_version_for_org(org_a, p_a, v2, 'api_key', 'key-1', NULL, 'req-11b', NULL, false);   -- live v2 (from 1)
  DELETE FROM private.prompt_versions WHERE id = v1;
  BEGIN
    PERFORM private.rollback_prompt_for_org(org_a, p_a, NULL, 'user', 'user-1', NULL, 'req-11c', NULL, false);
    RAISE EXCEPTION 'expected LX410';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS sqlstate_got = RETURNED_SQLSTATE;
    ASSERT sqlstate_got = 'LX410', format('rollback to a deleted version should be LX410, got %s', sqlstate_got);
  END;
  RAISE NOTICE 'ok: deleted previous version';

  -- ----------------- 12. history survives deleting the versions it mentions
  SELECT count(*) INTO n FROM private.promotion_events WHERE prompt_id = p_a AND (from_version_id = v1 OR to_version_id = v1);
  ASSERT n >= 1, 'events about the deleted version remain';
  RAISE NOTICE 'ok: history is immutable';

  -- ------------------------------------------------------ 13. key scopes
  INSERT INTO private.api_keys (organisation_id, created_by, name, key_prefix, key_hash, scopes)
    VALUES (org_a, user_a, 'ci', 'lx_live_ab12', repeat('a', 64), ARRAY['read','promote']);
  BEGIN
    INSERT INTO private.api_keys (organisation_id, created_by, name, key_prefix, key_hash, scopes)
      VALUES (org_a, user_a, 'bad', 'lx_live_cd34', repeat('b', 64), ARRAY['bogus']);
    RAISE EXCEPTION 'expected check violation';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO private.api_keys (organisation_id, created_by, name, key_prefix, key_hash, scopes, allowed_prompt_ids)
      VALUES (org_a, user_a, 'empty', 'lx_live_ef56', repeat('c', 64), ARRAY['promote'], ARRAY[]::uuid[]);
    RAISE EXCEPTION 'expected check violation';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO private.api_keys (organisation_id, created_by, name, key_prefix, key_hash, scopes, allowed_prompt_ids)
    VALUES (org_a, user_a, 'one-prompt', 'lx_live_gh78', repeat('d', 64), ARRAY['promote'], ARRAY[p_a]);
  RAISE NOTICE 'ok: promote scope and allowlist constraints';

  -- The dashboard reads keys through api.my_api_keys, so it must expose the allowlist.
  -- (A local replay of the repo's migrations needs an auth.jwt() stub for this view to exist.)
  ASSERT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'api' AND table_name = 'my_api_keys' AND column_name = 'allowed_prompt_ids'
  ), 'api.my_api_keys must expose allowed_prompt_ids';
  ASSERT (SELECT array_agg(column_name::text ORDER BY ordinal_position) FROM information_schema.columns
           WHERE table_schema = 'api' AND table_name = 'my_api_keys' AND column_name <> 'allowed_prompt_ids')
       = ARRAY['id','name','key_prefix','scopes','byok_provider','is_byok','last_used_at','expires_at','revoked_at','created_at'],
    'the existing view columns must be unchanged';
  RAISE NOTICE 'ok: api.my_api_keys exposes the allowlist';

  -- ------------------------------------------------ 14. privileges and locking
  ASSERT NOT has_function_privilege('authenticated', 'private.promote_version_for_org(uuid,uuid,uuid,text,text,uuid,text,int,boolean)', 'EXECUTE'), 'authenticated cannot execute promote';
  ASSERT NOT has_function_privilege('anon', 'private.rollback_prompt_for_org(uuid,uuid,int,text,text,uuid,text,int,boolean)', 'EXECUTE'), 'anon cannot execute rollback';
  ASSERT has_function_privilege('service_role', 'private.promote_version_for_org(uuid,uuid,uuid,text,text,uuid,text,int,boolean)', 'EXECUTE'), 'service_role can execute promote';
  ASSERT NOT has_function_privilege('authenticated', 'api.promote_version(uuid)', 'EXECUTE'),
    'the legacy api.promote_version must not be callable by any signed-in user (bypasses role check and history)';
  ASSERT pg_get_functiondef('private.promote_version_for_org(uuid,uuid,uuid,text,text,uuid,text,int,boolean)'::regprocedure) ILIKE '%FOR UPDATE%', 'promote locks the prompt row';
  ASSERT pg_get_functiondef('private.rollback_prompt_for_org(uuid,uuid,int,text,text,uuid,text,int,boolean)'::regprocedure) ILIKE '%FOR UPDATE%', 'rollback locks the prompt row';
  RAISE NOTICE 'ok: privileges and row locks';

  -- ---------------------------------------------------- 15. idempotency purge
  INSERT INTO private.idempotency_keys (org_id, key, route, request_hash, status_code, response, created_at)
    VALUES (org_a, 'old', 'promote', 'h', 200, '{}'::jsonb, now() - interval '25 hours'),
           (org_a, 'new', 'promote', 'h', 200, '{}'::jsonb, now());
  ASSERT private.purge_idempotency_keys() = 1, 'only the expired key is purged';
  ASSERT (SELECT count(*) FROM private.idempotency_keys WHERE org_id = org_a) = 1, 'fresh key kept';
  RAISE NOTICE 'ok: idempotency purge';

  RAISE NOTICE 'ALL PROMOTION ASSERTIONS PASSED';
END
$$;

ROLLBACK;
