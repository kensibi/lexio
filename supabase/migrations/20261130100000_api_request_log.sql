-- Request log: one row per API request (including rejected ones) and per
-- queue job, keyed by request_id so an operation can be traced end to end.
-- Never stores bodies, query strings, raw credentials or prompt text; only the
-- 16-char API key prefix. Written by the backend with the service role.
-- Retention: 30 days (daily pg_cron purge).

CREATE TABLE private.api_request_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  text NOT NULL,
  org_id      uuid REFERENCES private.organisations(id) ON DELETE CASCADE,
  api_key_id  uuid REFERENCES private.api_keys(id) ON DELETE SET NULL,
  key_prefix  text,
  actor_type  text CHECK (actor_type IN ('user', 'api_key')),
  actor_id    text,
  method      text NOT NULL,
  route       text NOT NULL,
  status      smallint NOT NULL,
  latency_ms  integer NOT NULL,
  error_code  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX api_request_log_org_created_idx ON private.api_request_log (org_id, created_at DESC);
CREATE INDEX api_request_log_request_id_idx  ON private.api_request_log (request_id);
CREATE INDEX api_request_log_created_idx     ON private.api_request_log (created_at);

-- Service role only: RLS on, no policies, no grants to API roles.
ALTER TABLE private.api_request_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.api_request_log FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON private.api_request_log TO service_role;

CREATE OR REPLACE FUNCTION private.purge_api_request_log(p_batch_size int DEFAULT 50000)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, pg_temp
AS $$
DECLARE
  v_deleted integer;
BEGIN
  IF p_batch_size IS NULL OR p_batch_size < 1 THEN
    RAISE EXCEPTION 'p_batch_size must be >= 1';
  END IF;

  WITH victims AS (
    SELECT id FROM private.api_request_log
    WHERE created_at < now() - interval '30 days'
    ORDER BY created_at
    LIMIT p_batch_size
    FOR UPDATE SKIP LOCKED
  ),
  gone AS (
    DELETE FROM private.api_request_log l USING victims v
    WHERE l.id = v.id
    RETURNING 1
  )
  SELECT count(*)::int INTO v_deleted FROM gone;

  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION private.purge_api_request_log(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.purge_api_request_log(int) TO service_role;

-- Daily at 03:30 UTC. Idempotent: drop any existing job of this name first.
CREATE EXTENSION IF NOT EXISTS pg_cron;

DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'lexio-request-log-purge';
END;
$$;

SELECT cron.schedule(
  'lexio-request-log-purge',
  '30 3 * * *',
  $cron$ select private.purge_api_request_log(50000); $cron$
);

-- Manual check (do not run in prod without review):
--   insert a row, backdate created_at by 31 days, `select private.purge_api_request_log();` -> 1
