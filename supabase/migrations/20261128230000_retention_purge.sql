-- Retention enforcement: blank the raw model output text of old comparison
-- results according to each organisation's retention_days.
--
-- Scope (deliberately narrow): only private.comparison_results.output_text is
-- cleared (set to '' since the column is NOT NULL) and raw_output_stored set to
-- false. Scores, tokens, cost, model ids, errors, comparisons, prompts,
-- versions, audit logs and usage tables are untouched.
--
-- Orgs with retention_days < 1 are skipped (treated as "keep forever").
-- Work is bounded per call by p_batch_size; the daily cron drains a backlog
-- over successive days (call the function repeatedly by hand to go faster).
-- One audit row per affected org per run is written to private.audit_events.

CREATE OR REPLACE FUNCTION private.purge_expired_outputs(p_batch_size int DEFAULT 5000)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, pg_temp
AS $$
DECLARE
  v_total integer := 0;
  v_run   timestamptz := now();
BEGIN
  IF p_batch_size IS NULL OR p_batch_size < 1 THEN
    RAISE EXCEPTION 'p_batch_size must be >= 1';
  END IF;

  WITH victims AS (
    SELECT cr.id, c.organisation_id
    FROM private.comparison_results cr
    JOIN private.comparisons  c ON c.id = cr.comparison_id
    JOIN private.organisations o ON o.id = c.organisation_id
    WHERE cr.raw_output_stored
      AND o.retention_days >= 1
      AND cr.created_at < v_run - make_interval(days => o.retention_days)
    ORDER BY cr.created_at
    LIMIT p_batch_size
    FOR UPDATE OF cr SKIP LOCKED
  ),
  purged AS (
    UPDATE private.comparison_results cr
       SET output_text = '', raw_output_stored = false
      FROM victims v
     WHERE cr.id = v.id
    RETURNING v.organisation_id
  ),
  per_org AS (
    SELECT organisation_id AS org_id, count(*)::int AS n
    FROM purged GROUP BY organisation_id
  ),
  audited AS (
    INSERT INTO private.audit_events (org_id, actor_type, action, entity_type, after)
    SELECT org_id, 'system', 'retention.purge', 'comparison_results',
           jsonb_build_object('count', n, 'run_at', v_run)
    FROM per_org
    RETURNING 1
  )
  SELECT coalesce(sum(n), 0)::int INTO v_total FROM per_org;

  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION private.purge_expired_outputs(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.purge_expired_outputs(int) TO service_role;

-- Daily schedule, 03:15 UTC. Idempotent: drop any existing job of this name.
CREATE EXTENSION IF NOT EXISTS pg_cron;

DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'lexio-retention-purge';
END;
$$;

SELECT cron.schedule(
  'lexio-retention-purge',
  '15 3 * * *',
  $cron$ select private.purge_expired_outputs(5000); $cron$
);

-- Manual check (do not run in prod without review):
--   1. set an org's retention_days = 1; backdate a result:
--        update private.comparison_results set created_at = now() - interval '3 days' where id = '<id>';
--   2. select private.purge_expired_outputs();   -- expect 1
--   3. the row has output_text = '' and raw_output_stored = false; scores intact;
--      private.audit_events has a 'retention.purge' row for the org.
--   4. a second call returns 0 (idempotent).
