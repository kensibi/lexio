-- Remove database columns that imply protections Lexio does not provide (issue #110).
--
-- Dropped (nothing in the backend reads or writes any of them, and no code path redacts, scans or
-- withholds anything because of them):
--   private.comparison_results.safety_status
--   private.comparison_results.pii_redacted
--   private.organisations.pii_redaction_enabled
--   private.organisations.safety_policy_level
--   private.organisations.raw_output_storage_enabled
--
-- Kept, because real behaviour backs them (private.purge_expired_outputs(), the daily retention purge):
--   private.organisations.retention_days
--   private.comparison_results.raw_output_stored   (set to false when the purge blanks output_text)
--
-- api.my_comparison_results selected safety_status and pii_redacted, so it is recreated without them.
-- A view cannot lose columns through CREATE OR REPLACE, hence DROP + CREATE (as in
-- 20260614000200_expose_result_safety_fields.sql). The recreated view has the same remaining columns in
-- the same order and the same WHERE clause, and no view options (a definer view, like the original).
-- The migrations never grant on this view explicitly (access comes from the api schema's default
-- privileges), so the DO block copies whatever privileges the view has before it is dropped and applies
-- them to the new one. No CASCADE anywhere: if anything else depended on the view, the DROP would fail.
--
-- Searched all migrations first: no other view, function, trigger, policy or index references the five
-- columns (the only mentions are the migration that added them and the view recreated here), and no view
-- uses SELECT * over private.organisations or private.comparison_results.

-- 1. View ----------------------------------------------------------------------------------------------
DO $$
DECLARE
  g record;
BEGIN
  CREATE TEMP TABLE _my_comparison_results_grants ON COMMIT DROP AS
    SELECT
      CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE quote_ident(r.rolname) END AS grantee,
      a.privilege_type
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    LEFT JOIN pg_roles r ON r.oid = a.grantee
    WHERE n.nspname = 'api'
      AND c.relname = 'my_comparison_results'
      AND a.grantee <> c.relowner;

  DROP VIEW IF EXISTS api.my_comparison_results;

  CREATE VIEW api.my_comparison_results AS
  SELECT
    cr.id,
    cr.comparison_id,
    cr.model_id,
    cr.invocation_source,
    cr.output_text,
    cr.input_tokens,
    cr.output_tokens,
    cr.latency_ms,
    cr.cost_usd,
    cr.scores,
    cr.composite_score,
    cr.error_message,
    cr.raw_output_stored,
    cr.created_at
  FROM private.comparison_results cr
  JOIN private.comparisons c ON c.id = cr.comparison_id
  WHERE c.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid;

  FOR g IN SELECT grantee, privilege_type FROM _my_comparison_results_grants LOOP
    EXECUTE format('GRANT %s ON api.my_comparison_results TO %s', g.privilege_type, g.grantee);
  END LOOP;
END;
$$;

-- The dashboard reads this view as a signed-in user; make that explicit even if the copied list was empty.
GRANT SELECT ON api.my_comparison_results TO authenticated;

-- 2. Columns -------------------------------------------------------------------------------------------
-- The CHECK constraints on safety_status and safety_policy_level are dropped with their columns.
ALTER TABLE private.comparison_results
  DROP COLUMN IF EXISTS safety_status,
  DROP COLUMN IF EXISTS pii_redacted;

ALTER TABLE private.organisations
  DROP COLUMN IF EXISTS pii_redaction_enabled,
  DROP COLUMN IF EXISTS safety_policy_level,
  DROP COLUMN IF EXISTS raw_output_storage_enabled;
