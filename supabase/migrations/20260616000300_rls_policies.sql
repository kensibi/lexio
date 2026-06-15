-- Migration C: Enable RLS on all private tables
-- Implements: docs/migration-rls-security-hardening.md §4, Migration C
--
-- Pattern: every table gets a service_role bypass policy (preserves existing
-- Edge Function and Python worker behaviour) plus an org_isolation policy for
-- the authenticated role on tables that carry organisation_id.
--
-- Unscoped authenticated queries now return zero rows instead of all rows.
-- This is a safe, non-breaking change for existing Edge Functions which all
-- use service_role and are therefore unaffected by RLS.

-- ── organisations ─────────────────────────────────────────────────────────────
ALTER TABLE private.organisations ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.organisations
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.organisations
  TO authenticated
  USING (id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── users ─────────────────────────────────────────────────────────────────────
ALTER TABLE private.users ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.users
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.users
  TO authenticated
  USING (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── api_keys ──────────────────────────────────────────────────────────────────
ALTER TABLE private.api_keys ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.api_keys
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.api_keys
  TO authenticated
  USING (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid)
  WITH CHECK (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── prompts ───────────────────────────────────────────────────────────────────
ALTER TABLE private.prompts ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.prompts
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.prompts
  TO authenticated
  USING (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid)
  WITH CHECK (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── prompt_versions ───────────────────────────────────────────────────────────
ALTER TABLE private.prompt_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.prompt_versions
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.prompt_versions
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM private.prompts p
      WHERE p.id = prompt_versions.prompt_id
        AND p.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
    )
  );

-- ── comparisons ───────────────────────────────────────────────────────────────
ALTER TABLE private.comparisons ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.comparisons
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.comparisons
  TO authenticated
  USING (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid)
  WITH CHECK (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── comparison_results ────────────────────────────────────────────────────────
ALTER TABLE private.comparison_results ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.comparison_results
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.comparison_results
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM private.comparisons c
      WHERE c.id = comparison_results.comparison_id
        AND c.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
    )
  );

-- ── token_usage ───────────────────────────────────────────────────────────────
ALTER TABLE private.token_usage ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.token_usage
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.token_usage
  TO authenticated
  USING (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid)
  WITH CHECK (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── eval_token_usage ──────────────────────────────────────────────────────────
ALTER TABLE private.eval_token_usage ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.eval_token_usage
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.eval_token_usage
  TO authenticated
  USING (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid)
  WITH CHECK (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── sdk_fetch_log ─────────────────────────────────────────────────────────────
ALTER TABLE private.sdk_fetch_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.sdk_fetch_log
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.sdk_fetch_log
  TO authenticated
  USING (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid)
  WITH CHECK (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── billing_hourly_ledger ─────────────────────────────────────────────────────
ALTER TABLE private.billing_hourly_ledger ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.billing_hourly_ledger
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.billing_hourly_ledger
  TO authenticated
  USING (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── webhooks ──────────────────────────────────────────────────────────────────
ALTER TABLE private.webhooks ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.webhooks
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.webhooks
  TO authenticated
  USING (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid)
  WITH CHECK (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── webhook_deliveries ────────────────────────────────────────────────────────
ALTER TABLE private.webhook_deliveries ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.webhook_deliveries
  TO service_role USING (true) WITH CHECK (true);

-- webhook_deliveries has no direct organisation_id; access via webhook join
CREATE POLICY org_isolation ON private.webhook_deliveries
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM private.webhooks w
      WHERE w.id = webhook_deliveries.webhook_id
        AND w.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
    )
  );

-- ── test_runs ─────────────────────────────────────────────────────────────────
ALTER TABLE private.test_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.test_runs
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.test_runs
  TO authenticated
  USING (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid)
  WITH CHECK (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── prompt_suggestions ────────────────────────────────────────────────────────
ALTER TABLE private.prompt_suggestions ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.prompt_suggestions
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_isolation ON private.prompt_suggestions
  TO authenticated
  USING (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid)
  WITH CHECK (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── suggestion_events ─────────────────────────────────────────────────────────
ALTER TABLE private.suggestion_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.suggestion_events
  TO service_role USING (true) WITH CHECK (true);

-- suggestion_events has no direct organisation_id; access via suggestion join
CREATE POLICY org_isolation ON private.suggestion_events
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM private.prompt_suggestions ps
      WHERE ps.id = suggestion_events.suggestion_id
        AND ps.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
    )
  );

-- ── rate_limit_overrides ──────────────────────────────────────────────────────
-- System reference table. service_role bypass only; authenticated gets read-only
-- access scoped to their own org.
ALTER TABLE private.rate_limit_overrides ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.rate_limit_overrides
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY org_read ON private.rate_limit_overrides
  TO authenticated
  USING (organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid);

-- ── model_configurations ──────────────────────────────────────────────────────
-- Platform-wide table; all authenticated users may read active configs.
ALTER TABLE private.model_configurations ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.model_configurations
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY authenticated_read ON private.model_configurations
  TO authenticated
  USING (is_active = true);

-- ── audit_log ─────────────────────────────────────────────────────────────────
-- No authenticated read policy here; reads go through api.my_audit_log view only.
ALTER TABLE private.audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.audit_log
  TO service_role USING (true) WITH CHECK (true);

CREATE POLICY lexio_worker_read ON private.audit_log
  TO lexio_worker USING (true);
