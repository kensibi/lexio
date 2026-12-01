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
-- No CASCADE: if anything else depended on the view, the DROP would fail.
--
-- Searched all migrations first: no other view, function, trigger, policy or index references the five
-- columns (the only mentions are the migration that added them and the view recreated here), and no view
-- uses SELECT * over private.organisations or private.comparison_results.

-- Fail fast instead of queuing reads behind a long transaction while the ACCESS EXCLUSIVE locks are taken.
SET lock_timeout = '5s';

-- 1. View ----------------------------------------------------------------------------------------------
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

-- Production ACL is owner + anon=SELECT + authenticated=SELECT; set it explicitly so it does not depend on default privileges.
REVOKE ALL ON api.my_comparison_results FROM anon, authenticated;
GRANT SELECT ON api.my_comparison_results TO anon, authenticated;

-- 2. Columns -------------------------------------------------------------------------------------------
-- The CHECK constraints on safety_status and safety_policy_level are dropped with their columns.
ALTER TABLE private.comparison_results
  DROP COLUMN IF EXISTS safety_status,
  DROP COLUMN IF EXISTS pii_redacted;

ALTER TABLE private.organisations
  DROP COLUMN IF EXISTS pii_redaction_enabled,
  DROP COLUMN IF EXISTS safety_policy_level,
  DROP COLUMN IF EXISTS raw_output_storage_enabled;

RESET lock_timeout;
