-- Audit events: structured audit trail for mutating API operations.
-- Written by the FastAPI backend via service_role; read by users through
-- the org-scoped api.my_audit_events view.

-- ── Table ─────────────────────────────────────────────────────────────────────
CREATE TABLE private.audit_events (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid        NOT NULL,
  actor_type  text        NOT NULL CHECK (actor_type IN ('user', 'api_key', 'system')),
  actor_id    uuid,
  action      text        NOT NULL,
  entity_type text        NOT NULL,
  entity_id   uuid,
  before      jsonb,
  after       jsonb,
  request_id  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_events_org_created_idx    ON private.audit_events (org_id, created_at DESC);
CREATE INDEX audit_events_entity_idx         ON private.audit_events (entity_type, entity_id);

-- ── Grants ────────────────────────────────────────────────────────────────────
REVOKE ALL ON private.audit_events FROM PUBLIC;
GRANT INSERT, SELECT ON private.audit_events TO service_role;

-- ── RLS ───────────────────────────────────────────────────────────────────────
-- No authenticated read policy here; reads go through api.my_audit_events only.
ALTER TABLE private.audit_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_role_bypass ON private.audit_events
  TO service_role USING (true) WITH CHECK (true);

-- ── api.my_audit_events view ──────────────────────────────────────────────────
-- Exposes audit events scoped to the calling user's organisation.
-- Restricted to owner/admin callers: audit payloads can contain privileged
-- data (e.g. pending invite email addresses), so members/viewers must not
-- read them. Role is resolved via private.users on auth.uid(), matching the
-- pattern used by the SECURITY DEFINER functions in
-- 20260616000200_roles_and_secdef_functions.sql.
CREATE OR REPLACE VIEW api.my_audit_events
WITH (security_invoker = false)  -- SECURITY DEFINER semantics via view owner
AS
SELECT
  ae.id,
  ae.actor_type,
  ae.action,
  ae.entity_type,
  ae.entity_id,
  ae.after,
  ae.request_id,
  ae.created_at
FROM private.audit_events ae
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
