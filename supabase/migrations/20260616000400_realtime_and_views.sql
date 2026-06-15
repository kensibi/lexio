-- Migration D: Realtime authorisation + api.my_audit_log view
-- Implements: docs/migration-rls-security-hardening.md §4, Migration D

-- ── Realtime comparison access guard ─────────────────────────────────────────
-- Called by Supabase Realtime authorisation hook when a client subscribes to
-- changes on private.comparison_results. Returns false for cross-org access.

CREATE OR REPLACE FUNCTION public.validate_comparison_access(p_comparison_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = private, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM private.comparisons
    WHERE id = p_comparison_id
      AND organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
  );
$$;

REVOKE EXECUTE ON FUNCTION public.validate_comparison_access FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.validate_comparison_access TO authenticated;

-- ── api.my_audit_log view ─────────────────────────────────────────────────────
-- Exposes audit log rows scoped to the calling user's organisation.
-- Excludes old_values (prevents credential leakage), actor IDs (internal),
-- and the raw id column. Access restricted to authenticated role via the view.

CREATE OR REPLACE VIEW api.my_audit_log
WITH (security_invoker = false)  -- SECURITY DEFINER semantics via view owner
AS
SELECT
  al.recorded_at,
  u.email  AS actor_email,   -- null if actor no longer exists
  al.action,
  al.table_name,
  al.record_id,
  al.new_values
FROM private.audit_log al
LEFT JOIN private.users u ON u.supabase_auth_id = al.actor_user_id
WHERE al.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
ORDER BY al.recorded_at DESC;

-- Grant SELECT on the view to authenticated role.
-- The view is owned by postgres (SECURITY DEFINER semantics), so it reads
-- private.audit_log via the service_role_bypass policy.
GRANT SELECT ON api.my_audit_log TO authenticated;
