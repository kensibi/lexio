-- API usage dashboard.
--
-- Part 1: two extra things the request log records so usage can be broken down.
--   prompt_slug  the prompt a request was about (validated slug; set only after the prompt is confirmed
--                to belong to the caller's organisation, or, for a plain prompt fetch, the requested slug)
--   sdk_version  the X-Lexio-SDK-Version header (validated), NULL for raw REST calls
-- Requests are attributed to an organisation ONLY from a verified credential (org_id is set by auth);
-- nothing here attributes by key prefix, which anyone who has seen the dashboard could forge. Rows with
-- no org_id (calls rejected for an unknown or wrong key, which cannot be tied to anyone) are never counted.

ALTER TABLE private.api_request_log
  ADD COLUMN IF NOT EXISTS prompt_slug text,
  ADD COLUMN IF NOT EXISTS sdk_version text;

-- Part 2: the whole usage page in one organisation-scoped query.
--
-- Counted rows: org_id = p_org_id (a NULL or unknown organisation matches nothing), inside [p_from, p_to),
-- never queue-job rows, and, when p_sdk_only, only /sdk/ routes. Succeeded = status < 400. Failed is split
-- into auth (401, 403), rate_limited (429), client (other 4xx) and server (5xx). Time is UTC whatever the
-- session timezone. Called only by the backend (service role); the route passes the organisation from the
-- caller's token, never from a request parameter.
CREATE OR REPLACE FUNCTION private.usage_summary(
  p_org_id     uuid,
  p_from       timestamptz,
  p_to         timestamptz,
  p_bucket     text,
  p_api_key_id uuid    DEFAULT NULL,
  p_prompt     text    DEFAULT NULL,
  p_sdk_only   boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = private, pg_temp
AS $$
DECLARE
  v_step   interval;
  v_result jsonb;
BEGIN
  IF p_bucket IS NULL OR p_bucket NOT IN ('hour', 'day') THEN
    RAISE EXCEPTION 'invalid bucket: % (expected hour or day)', p_bucket;
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from >= p_to THEN
    RAISE EXCEPTION 'invalid range: from must be before to';
  END IF;
  v_step := CASE p_bucket WHEN 'hour' THEN interval '1 hour' ELSE interval '1 day' END;
  IF extract(epoch FROM (p_to - p_from)) / extract(epoch FROM v_step) > 1000 THEN
    RAISE EXCEPTION 'invalid range: too many % buckets', p_bucket;
  END IF;

  WITH rows AS (
    SELECT l.*
    FROM private.api_request_log l
    WHERE l.org_id = p_org_id
      AND l.created_at >= p_from AND l.created_at < p_to
      AND l.method <> 'JOB'
      AND (NOT p_sdk_only OR l.route LIKE '/sdk/%')
      AND (p_api_key_id IS NULL OR l.api_key_id = p_api_key_id)
      AND (p_prompt IS NULL OR l.prompt_slug = p_prompt)
  ),
  tot AS (
    SELECT
      count(*)                                                                 AS requests,
      count(*) FILTER (WHERE status < 400)                                     AS succeeded,
      count(*) FILTER (WHERE status >= 400)                                    AS failed,
      count(*) FILTER (WHERE status IN (401, 403))                             AS auth,
      count(*) FILTER (WHERE status = 429)                                     AS rate_limited,
      count(*) FILTER (WHERE status >= 400 AND status < 500 AND status NOT IN (401, 403, 429)) AS client,
      count(*) FILTER (WHERE status >= 500)                                    AS server,
      percentile_cont(0.5)  WITHIN GROUP (ORDER BY latency_ms)                 AS p50,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)                 AS p95
    FROM rows
  ),
  buckets AS (
    SELECT gs AS t
    FROM generate_series(
      date_trunc(p_bucket, p_from AT TIME ZONE 'UTC'),
      date_trunc(p_bucket, (p_to - interval '1 microsecond') AT TIME ZONE 'UTC'),
      v_step
    ) gs
  ),
  series AS (
    SELECT b.t,
           count(*) FILTER (WHERE r.status < 400)  AS succeeded,
           count(*) FILTER (WHERE r.status >= 400) AS failed
    FROM buckets b
    LEFT JOIN rows r ON date_trunc(p_bucket, r.created_at AT TIME ZONE 'UTC') = b.t
    GROUP BY b.t
  ),
  by_key AS (
    SELECT r.api_key_id, k.name, k.key_prefix,
           count(*) AS requests, count(*) FILTER (WHERE r.status >= 400) AS failed
    FROM rows r
    LEFT JOIN private.api_keys k ON k.id = r.api_key_id AND k.organisation_id = p_org_id
    GROUP BY r.api_key_id, k.name, k.key_prefix
    ORDER BY requests DESC, k.name NULLS LAST
    LIMIT 20
  ),
  by_prompt AS (
    SELECT prompt_slug AS slug, count(*) AS requests, count(*) FILTER (WHERE status >= 400) AS failed
    FROM rows WHERE prompt_slug IS NOT NULL
    GROUP BY prompt_slug ORDER BY requests DESC, prompt_slug LIMIT 20
  ),
  by_route AS (
    SELECT route, count(*) AS requests, count(*) FILTER (WHERE status >= 400) AS failed,
           percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) AS p95
    FROM rows GROUP BY route ORDER BY requests DESC, route LIMIT 20
  ),
  by_sdk AS (
    SELECT coalesce(sdk_version, 'none') AS sdk_version, count(*) AS requests, count(*) FILTER (WHERE status >= 400) AS failed
    FROM rows GROUP BY coalesce(sdk_version, 'none') ORDER BY requests DESC, 1 LIMIT 10
  ),
  recent AS (
    SELECT r.request_id, r.route, r.method, r.status, r.error_code, k.name AS key_name, r.key_prefix, r.prompt_slug, r.created_at
    FROM rows r
    LEFT JOIN private.api_keys k ON k.id = r.api_key_id AND k.organisation_id = p_org_id
    WHERE r.status >= 400
    ORDER BY r.created_at DESC LIMIT 20
  )
  SELECT jsonb_build_object(
    'totals', (SELECT jsonb_build_object(
        'requests', requests, 'succeeded', succeeded, 'failed', failed,
        'failed_by', jsonb_build_object('auth', auth, 'rate_limited', rate_limited, 'client', client, 'server', server),
        'success_rate', CASE WHEN requests = 0 THEN NULL ELSE round(succeeded::numeric / requests, 4) END
      ) FROM tot),
    'latency', (SELECT jsonb_build_object('p50_ms', round(p50::numeric, 1), 'p95_ms', round(p95::numeric, 1)) FROM tot),
    'series', coalesce((SELECT jsonb_agg(jsonb_build_object(
        't', to_char(t, 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'succeeded', succeeded, 'failed', failed) ORDER BY t) FROM series), '[]'::jsonb),
    'by_key', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'api_key_id', api_key_id, 'name', name, 'key_prefix', key_prefix, 'requests', requests, 'failed', failed)
        ORDER BY requests DESC, name NULLS LAST) FROM by_key), '[]'::jsonb),
    'by_prompt', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'slug', slug, 'requests', requests, 'failed', failed) ORDER BY requests DESC, slug) FROM by_prompt), '[]'::jsonb),
    'by_route', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'route', route, 'requests', requests, 'failed', failed, 'p95_ms', round(p95::numeric, 1))
        ORDER BY requests DESC, route) FROM by_route), '[]'::jsonb),
    'by_sdk_version', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'sdk_version', sdk_version, 'requests', requests, 'failed', failed) ORDER BY requests DESC, sdk_version) FROM by_sdk), '[]'::jsonb),
    'recent_failures', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'request_id', request_id, 'route', route, 'method', method, 'status', status, 'error_code', error_code,
        'key_name', key_name, 'key_prefix', key_prefix, 'prompt_slug', prompt_slug, 'created_at', created_at)
        ORDER BY created_at DESC) FROM recent), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION private.usage_summary(uuid, timestamptz, timestamptz, text, uuid, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.usage_summary(uuid, timestamptz, timestamptz, text, uuid, text, boolean)
  TO service_role;
