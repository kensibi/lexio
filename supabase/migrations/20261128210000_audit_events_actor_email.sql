-- Expose the actor's email on api.my_audit_events so the Audit Log page can
-- show who performed an action instead of just "user" / "api_key".
--
-- audit_events.actor_id holds the Supabase auth uid for user actors
-- (UserContext.user_id = JWT sub), i.e. private.users.supabase_auth_id, and the
-- api key id for api_key actors (no email -> NULL).
--
-- New columns are appended at the END so CREATE OR REPLACE VIEW is valid; the
-- existing columns, security_invoker = false, owner/admin-only filter, org
-- scoping and the GRANT are unchanged. The actor join is restricted to the
-- same organisation (au.organisation_id = ae.org_id) so no cross-org emails
-- can be exposed.
CREATE OR REPLACE VIEW api.my_audit_events
WITH (security_invoker = false)
AS
SELECT
  ae.id,
  ae.actor_type,
  ae.action,
  ae.entity_type,
  ae.entity_id,
  ae.after,
  ae.request_id,
  ae.created_at,
  au.email::text AS actor_email
FROM private.audit_events ae
LEFT JOIN private.users au
  ON ae.actor_type = 'user'
 AND au.supabase_auth_id = ae.actor_id
 AND au.organisation_id = ae.org_id
WHERE ae.org_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
  AND EXISTS (
    SELECT 1 FROM private.users u
    WHERE u.supabase_auth_id = auth.uid()
      AND u.organisation_id = ae.org_id
      AND u.deleted_at IS NULL
      AND u.role IN ('owner', 'admin')
  )
ORDER BY ae.created_at DESC;

GRANT SELECT ON api.my_audit_events TO authenticated;
