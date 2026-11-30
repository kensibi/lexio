-- Manual SQL assertions for private.usage_summary (20261130130000_api_usage.sql).
-- Run against a LOCAL database only (never the remote project):
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/manual/usage.sql
-- One transaction, rolled back; any failed assertion raises; success ends with "ALL USAGE ASSERTIONS PASSED".
--
-- Expected numbers are worked out by hand in the comments, independent of the implementation.

BEGIN;

CREATE FUNCTION pg_temp.logrow(p_org uuid, p_key uuid, p_prefix text, p_route text, p_method text, p_status int,
                               p_latency int, p_ts timestamptz, p_slug text, p_sdk text) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO private.api_request_log
    (request_id, org_id, api_key_id, key_prefix, method, route, status, latency_ms, created_at, prompt_slug, sdk_version, error_code)
  VALUES (gen_random_uuid()::text, p_org, p_key, p_prefix, p_method, p_route, p_status, p_latency, p_ts, p_slug, p_sdk,
          CASE WHEN p_status >= 400 THEN 'e' || p_status ELSE NULL END);
$$;

DO $$
DECLARE
  org_a uuid; org_b uuid; user_a uuid; user_b uuid; key_a1 uuid; key_a2 uuid; key_b1 uuid;
  from_ts timestamptz := '2026-11-01 00:00:00+00';
  to_ts   timestamptz := '2026-11-08 00:00:00+00';
  r jsonb; n int; s numeric;
BEGIN
  -- ---------------------------------------------------------------- fixtures
  INSERT INTO private.organisations (name, slug) VALUES ('Org A', 'usage-a') RETURNING id INTO org_a;
  INSERT INTO private.organisations (name, slug) VALUES ('Org B', 'usage-b') RETURNING id INTO org_b;
  INSERT INTO private.users (organisation_id, supabase_auth_id, email) VALUES (org_a, gen_random_uuid(), 'a@usage.test') RETURNING id INTO user_a;
  INSERT INTO private.users (organisation_id, supabase_auth_id, email) VALUES (org_b, gen_random_uuid(), 'b@usage.test') RETURNING id INTO user_b;
  INSERT INTO private.api_keys (organisation_id, created_by, name, key_prefix, key_hash) VALUES (org_a, user_a, 'a1-key', 'lx_live_aa11', repeat('a', 64)) RETURNING id INTO key_a1;
  INSERT INTO private.api_keys (organisation_id, created_by, name, key_prefix, key_hash) VALUES (org_a, user_a, 'a2-key', 'lx_live_aa22', repeat('b', 64)) RETURNING id INTO key_a2;
  INSERT INTO private.api_keys (organisation_id, created_by, name, key_prefix, key_hash) VALUES (org_b, user_b, 'b1-key', 'lx_live_bb11', repeat('c', 64)) RETURNING id INTO key_b1;

  -- Org A, SDK routes (12 rows). status / latency / day / key / slug / sdk
  PERFORM pg_temp.logrow(org_a, key_a1, 'lx_live_aa11', '/sdk/prompts', 'GET', 200,  10, '2026-11-01 10:00+00', 'greet', '1.1.0');
  PERFORM pg_temp.logrow(org_a, key_a1, 'lx_live_aa11', '/sdk/prompts', 'GET', 200,  20, '2026-11-01 10:30+00', 'greet', '1.1.0');
  PERFORM pg_temp.logrow(org_a, key_a1, 'lx_live_aa11', '/sdk/prompts', 'GET', 204,  30, '2026-11-02 09:00+00', 'greet', '1.1.0');
  PERFORM pg_temp.logrow(org_a, key_a2, 'lx_live_aa22', '/sdk/prompts', 'GET', 302,  40, '2026-11-02 11:00+00', 'greet', NULL);
  PERFORM pg_temp.logrow(org_a, key_a1, 'lx_live_aa11', '/sdk/prompts', 'GET', 400,  50, '2026-11-03 08:00+00', 'greet', '1.1.0');
  PERFORM pg_temp.logrow(org_a, key_a2, 'lx_live_aa22', '/sdk/prompts', 'GET', 401,  60, '2026-11-03 09:00+00', NULL, NULL);
  PERFORM pg_temp.logrow(org_a, key_a2, 'lx_live_aa22', '/sdk/prompts/{prompt_ref}/promote', 'POST', 403, 70, '2026-11-03 10:00+00', 'other-prompt', '1.1.0');
  PERFORM pg_temp.logrow(org_a, key_a1, 'lx_live_aa11', '/sdk/prompts', 'GET', 404,  80, '2026-11-04 08:00+00', 'greet', NULL);
  PERFORM pg_temp.logrow(org_a, key_a1, 'lx_live_aa11', '/sdk/prompts', 'GET', 422,  90, '2026-11-04 09:00+00', NULL, '1.1.0');
  PERFORM pg_temp.logrow(org_a, key_a1, 'lx_live_aa11', '/sdk/prompts', 'GET', 429,   5, '2026-11-05 08:00+00', NULL, NULL);
  PERFORM pg_temp.logrow(org_a, key_a1, 'lx_live_aa11', '/sdk/prompts', 'GET', 500, 100, '2026-11-05 09:00+00', 'greet', NULL);
  PERFORM pg_temp.logrow(org_a, key_a1, 'lx_live_aa11', '/sdk/prompts', 'GET', 503, 110, '2026-11-06 08:00+00', NULL, NULL);
  -- Org A rows that must NOT count by default
  PERFORM pg_temp.logrow(org_a, NULL, NULL, 'job:score_outputs', 'JOB', 200, 900, '2026-11-02 12:00+00', NULL, NULL);       -- queue job
  PERFORM pg_temp.logrow(org_a, NULL, NULL, '/dashboard/prompts', 'GET', 200, 15, '2026-11-02 12:00+00', NULL, NULL);        -- not an SDK route
  PERFORM pg_temp.logrow(org_a, key_a1, 'lx_live_aa11', '/sdk/prompts', 'GET', 200, 1, '2026-10-31 23:59:59+00', 'greet', NULL); -- before the window
  PERFORM pg_temp.logrow(org_a, key_a1, 'lx_live_aa11', '/sdk/prompts', 'GET', 200, 1, '2026-11-08 00:00:00+00', 'greet', NULL); -- exactly p_to (exclusive)
  -- Org B (3 rows: 2 ok, 1 server error), same slug on purpose
  PERFORM pg_temp.logrow(org_b, key_b1, 'lx_live_bb11', '/sdk/prompts', 'GET', 200, 10, '2026-11-02 08:00+00', 'greet', '1.1.0');
  PERFORM pg_temp.logrow(org_b, key_b1, 'lx_live_bb11', '/sdk/prompts', 'GET', 200, 10, '2026-11-02 09:00+00', 'greet', '1.1.0');
  PERFORM pg_temp.logrow(org_b, key_b1, 'lx_live_bb11', '/sdk/prompts', 'GET', 500, 10, '2026-11-02 10:00+00', 'greet', '1.1.0');
  -- SPOOFING: unverified requests (no org) that carry org A's displayed key prefix. They belong to nobody.
  PERFORM pg_temp.logrow(NULL, NULL, 'lx_live_aa11', '/sdk/prompts', 'GET', 401, 5, '2026-11-02 13:00+00', 'greet', NULL);
  PERFORM pg_temp.logrow(NULL, NULL, 'lx_live_aa11', '/sdk/prompts', 'GET', 401, 5, '2026-11-02 13:01+00', 'greet', NULL);
  PERFORM pg_temp.logrow(NULL, NULL, 'lx_live_aa11', '/sdk/prompts', 'GET', 429, 5, '2026-11-02 13:02+00', 'greet', NULL);

  -- ------------------------------------------------------------------ 1. totals for org A
  r := private.usage_summary(org_a, from_ts, to_ts, 'day');
  ASSERT (r->'totals'->>'requests')::int = 12, format('org A requests should be 12, got %s', r->'totals'->>'requests');
  ASSERT (r->'totals'->>'succeeded')::int = 4,  '200,200,204,302 are succeeded';
  ASSERT (r->'totals'->>'failed')::int = 8,     '8 failures';
  ASSERT (r->'totals'->'failed_by'->>'auth')::int = 2,         '401 + 403';
  ASSERT (r->'totals'->'failed_by'->>'rate_limited')::int = 1, '429';
  ASSERT (r->'totals'->'failed_by'->>'client')::int = 3,       '400 + 404 + 422';
  ASSERT (r->'totals'->'failed_by'->>'server')::int = 2,       '500 + 503';
  ASSERT abs((r->'totals'->>'success_rate')::numeric - 4.0/12) < 0.0001, 'success rate 4/12';
  -- latencies 5,10,20,30,40,50,60,70,80,90,100,110: p50 = (50+60)/2, p95 = 100 + 0.45*10
  ASSERT abs((r->'latency'->>'p50_ms')::numeric - 55) < 0.01,   'p50 is 55';
  ASSERT abs((r->'latency'->>'p95_ms')::numeric - 104.5) < 0.01, 'p95 is 104.5';
  RAISE NOTICE 'ok: totals, failure classes, success rate, percentiles';

  -- the spoofed rows (NULL org, org A''s prefix) and org B''s rows are not in A''s numbers (asserted by the 12 above)
  r := private.usage_summary(org_b, from_ts, to_ts, 'day');
  ASSERT (r->'totals'->>'requests')::int = 3 AND (r->'totals'->>'failed')::int = 1, 'org B sees only its own 3 rows';
  ASSERT (r->'by_key'->0->>'name') = 'b1-key', 'org B sees its own key only';
  ASSERT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'recent_failures') f WHERE f->>'key_name' = 'a1-key'), 'no org A data in org B';
  RAISE NOTICE 'ok: org isolation and no attribution by key prefix';

  -- a NULL organisation id must never mean "everyone"
  r := private.usage_summary(NULL, from_ts, to_ts, 'day');
  ASSERT (r->'totals'->>'requests')::int = 0, 'NULL org returns nothing';
  r := private.usage_summary(gen_random_uuid(), from_ts, to_ts, 'day');
  ASSERT (r->'totals'->>'requests')::int = 0, 'unknown org returns nothing';

  -- ------------------------------------------------------------------ 2. scope
  r := private.usage_summary(org_a, from_ts, to_ts, 'day', NULL, NULL, false);
  ASSERT (r->'totals'->>'requests')::int = 13, 'p_sdk_only=false adds the dashboard row (13); JOB rows stay excluded';
  RAISE NOTICE 'ok: scope';

  -- ------------------------------------------------------------------ 3. series
  r := private.usage_summary(org_a, from_ts, to_ts, 'day');
  ASSERT jsonb_array_length(r->'series') = 7, 'seven daily buckets, empty ones included';
  SELECT sum((e->>'succeeded')::int) INTO n FROM jsonb_array_elements(r->'series') e;
  ASSERT n = 4, 'series succeeded sums to the total';
  SELECT sum((e->>'failed')::int) INTO n FROM jsonb_array_elements(r->'series') e;
  ASSERT n = 8, 'series failed sums to the total';
  ASSERT (r->'series'->0->>'succeeded')::int = 2 AND (r->'series'->0->>'failed')::int = 0, 'Nov 1: two ok';
  ASSERT (r->'series'->2->>'failed')::int = 3, 'Nov 3: 400, 401, 403';
  ASSERT (r->'series'->6->>'succeeded')::int = 0 AND (r->'series'->6->>'failed')::int = 0, 'Nov 7 is an empty bucket, not missing';
  ASSERT (r->'series'->0->>'t')::timestamptz = '2026-11-01 00:00:00+00', 'bucket timestamps are UTC day starts';
  r := private.usage_summary(org_a, '2026-11-01 00:00+00', '2026-11-02 00:00+00', 'hour');
  ASSERT jsonb_array_length(r->'series') = 24, 'twenty-four hourly buckets';
  ASSERT (r->'series'->10->>'succeeded')::int = 2, 'both 10:xx rows land in the 10:00 bucket';
  RAISE NOTICE 'ok: series';

  -- ------------------------------------------------------------------ 4. breakdowns
  r := private.usage_summary(org_a, from_ts, to_ts, 'day');
  ASSERT (r->'by_key'->0->>'name') = 'a1-key' AND (r->'by_key'->0->>'requests')::int = 9 AND (r->'by_key'->0->>'failed')::int = 6, 'a1-key: 9 requests, 6 failed';
  ASSERT (r->'by_key'->1->>'name') = 'a2-key' AND (r->'by_key'->1->>'requests')::int = 3 AND (r->'by_key'->1->>'failed')::int = 2, 'a2-key: 3 requests, 2 failed';
  ASSERT (r->'by_prompt'->0->>'slug') = 'greet' AND (r->'by_prompt'->0->>'requests')::int = 7 AND (r->'by_prompt'->0->>'failed')::int = 3, 'greet: rows 1,2,3,4,5,8,11 = 7 requests; 5,8,11 failed = 3';
  ASSERT (r->'by_prompt'->1->>'slug') = 'other-prompt' AND (r->'by_prompt'->1->>'failed')::int = 1, 'other-prompt: 1 request, failed';
  ASSERT jsonb_array_length(r->'by_prompt') = 2, 'rows without a slug are not in by_prompt';
  ASSERT (r->'by_route'->0->>'route') = '/sdk/prompts' AND (r->'by_route'->0->>'requests')::int = 11 AND (r->'by_route'->0->>'failed')::int = 7, '/sdk/prompts: 11 requests, 7 failed';
  ASSERT (r->'by_route'->1->>'route') = '/sdk/prompts/{prompt_ref}/promote', 'promote route second';
  ASSERT (SELECT (e->>'requests')::int FROM jsonb_array_elements(r->'by_sdk_version') e WHERE e->>'sdk_version' = '1.1.0') = 6, 'SDK 1.1.0: 6 requests';
  ASSERT (SELECT (e->>'failed')::int FROM jsonb_array_elements(r->'by_sdk_version') e WHERE e->>'sdk_version' = '1.1.0') = 3, 'SDK 1.1.0: 3 failed';
  ASSERT (SELECT (e->>'requests')::int FROM jsonb_array_elements(r->'by_sdk_version') e WHERE e->>'sdk_version' = 'none') = 6, 'raw REST reported as "none": 6 requests';
  ASSERT jsonb_array_length(r->'recent_failures') = 8, 'eight failures listed';
  ASSERT (r->'recent_failures'->0->>'status')::int = 503, 'newest failure first';
  ASSERT (r->'recent_failures'->0)->>'request_id' IS NOT NULL AND (r->'recent_failures'->0)->>'route' IS NOT NULL, 'failure rows carry request id and route';
  RAISE NOTICE 'ok: breakdowns and recent failures';

  -- ------------------------------------------------------------------ 5. filters
  r := private.usage_summary(org_a, from_ts, to_ts, 'day', key_a1);
  ASSERT (r->'totals'->>'requests')::int = 9, 'filter by key a1';
  r := private.usage_summary(org_a, from_ts, to_ts, 'day', key_b1);
  ASSERT (r->'totals'->>'requests')::int = 0, 'org B''s key used by org A matches nothing, never B''s data';
  r := private.usage_summary(org_a, from_ts, to_ts, 'day', NULL, 'greet');
  ASSERT (r->'totals'->>'requests')::int = 7, 'filter by prompt greet (7 rows)';
  r := private.usage_summary(org_a, from_ts, to_ts, 'day', key_a2, 'greet');
  ASSERT (r->'totals'->>'requests')::int = 1, 'filters combine';
  RAISE NOTICE 'ok: filters';

  -- ------------------------------------------------------------------ 6. empty range
  r := private.usage_summary(org_a, '2025-01-01+00', '2025-01-04+00', 'day');
  ASSERT (r->'totals'->>'requests')::int = 0 AND (r->'totals'->>'failed')::int = 0, 'empty totals';
  ASSERT r->'totals'->'success_rate' = 'null'::jsonb, 'success_rate is null, not a division error';
  ASSERT r->'latency'->'p50_ms' = 'null'::jsonb AND r->'latency'->'p95_ms' = 'null'::jsonb, 'latency is null';
  ASSERT jsonb_array_length(r->'by_key') = 0 AND jsonb_array_length(r->'by_prompt') = 0 AND jsonb_array_length(r->'by_route') = 0
     AND jsonb_array_length(r->'by_sdk_version') = 0 AND jsonb_array_length(r->'recent_failures') = 0, 'empty breakdowns';
  ASSERT jsonb_array_length(r->'series') = 3, 'empty range still has its buckets, all zero';
  RAISE NOTICE 'ok: empty range';

  -- ------------------------------------------------------------------ 7. bad input and privileges
  BEGIN PERFORM private.usage_summary(org_a, from_ts, to_ts, 'week'); RAISE EXCEPTION 'expected failure';
  EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM LIKE '%bucket%', format('bad bucket should name the bucket, got: %s', SQLERRM); END;
  BEGIN PERFORM private.usage_summary(org_a, to_ts, from_ts, 'day'); RAISE EXCEPTION 'expected failure';
  EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM LIKE '%range%', format('reversed range should be rejected, got: %s', SQLERRM); END;
  BEGIN PERFORM private.usage_summary(org_a, '2020-01-01+00', to_ts, 'hour'); RAISE EXCEPTION 'expected failure';
  EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM LIKE '%range%', format('an absurdly long hourly range should be rejected, got: %s', SQLERRM); END;
  ASSERT NOT has_function_privilege('anon', 'private.usage_summary(uuid,timestamptz,timestamptz,text,uuid,text,boolean)', 'EXECUTE'), 'anon cannot run it';
  ASSERT NOT has_function_privilege('authenticated', 'private.usage_summary(uuid,timestamptz,timestamptz,text,uuid,text,boolean)', 'EXECUTE'), 'signed-in users cannot run it';
  ASSERT has_function_privilege('service_role', 'private.usage_summary(uuid,timestamptz,timestamptz,text,uuid,text,boolean)', 'EXECUTE'), 'the backend can';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                      WHERE p.oid = 'private.usage_summary(uuid,timestamptz,timestamptz,text,uuid,text,boolean)'::regprocedure
                        AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'), 'PUBLIC cannot run it';
  RAISE NOTICE 'ok: input validation and privileges';

  RAISE NOTICE 'ALL USAGE ASSERTIONS PASSED';
END
$$;

ROLLBACK;
