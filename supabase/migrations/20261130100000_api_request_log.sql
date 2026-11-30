-- Request log: one row per API request (including rejected ones) and per
-- queue job, keyed by request_id so an operation can be traced end to end.
-- Never stores bodies, query strings, raw credentials or prompt text; only the
-- 16-char API key prefix. Written by the backend with the service role.
-- Retention: 30 days (hourly, batched pg_cron purge).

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

-- Deletes expired rows in batches of p_batch_size, looping until a batch comes
-- back short or p_max_batches is reached (so one run clears up to
-- p_batch_size * p_max_batches rows; the hourly schedule drains any backlog).
CREATE OR REPLACE FUNCTION private.purge_api_request_log(
  p_batch_size int DEFAULT 20000,
  p_max_batches int DEFAULT 25
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, pg_temp
AS $$
DECLARE
  v_batch   integer;
  v_total   integer := 0;
  v_batches integer := 0;
BEGIN
  IF p_batch_size IS NULL OR p_batch_size < 1 THEN
    RAISE EXCEPTION 'p_batch_size must be >= 1';
  END IF;
  IF p_max_batches IS NULL OR p_max_batches < 1 THEN
    RAISE EXCEPTION 'p_max_batches must be >= 1';
  END IF;

  LOOP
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
    SELECT count(*)::int INTO v_batch FROM gone;

    v_total   := v_total + v_batch;
    v_batches := v_batches + 1;
    EXIT WHEN v_batch < p_batch_size OR v_batches >= p_max_batches;
  END LOOP;

  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION private.purge_api_request_log(int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.purge_api_request_log(int, int) TO service_role;

-- Hourly, at minute 30. Idempotent: drop any existing job of this name first.
CREATE EXTENSION IF NOT EXISTS pg_cron;

DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'lexio-request-log-purge';
END;
$$;

SELECT cron.schedule(
  'lexio-request-log-purge',
  '30 * * * *',
  $cron$ select private.purge_api_request_log(20000, 25); $cron$
);

-- Manual check (do not run in prod without review):
--   insert a row, backdate created_at by 31 days, `select private.purge_api_request_log();` -> 1
