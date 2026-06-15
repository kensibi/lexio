-- Migration A: Schema additions for RLS security hardening
-- Implements: docs/migration-rls-security-hardening.md §4, Migration A
-- NOTE: private.api_keys.last_used_at already exists (created in 20260606000300).
--       This migration adds only the audit_log table.

-- ── Immutable audit log ───────────────────────────────────────────────────────
-- SOC 2 C-1 requirement. Insert-only; UPDATE and DELETE are blocked by trigger.
-- Sensitive columns (key_hash, vault secret IDs, encrypted values) must never
-- appear in old_values / new_values — callers must redact before inserting.

CREATE TABLE private.audit_log (
  id               BIGSERIAL PRIMARY KEY,
  recorded_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  organisation_id  UUID REFERENCES private.organisations(id) ON DELETE SET NULL,
  actor_user_id    UUID,   -- nullable: null when action via API key with no session
  actor_key_id     UUID,   -- nullable: null when action via session token
  action           TEXT NOT NULL,        -- namespaced: 'prompt.created', 'api_key.revoked', etc.
  table_name       TEXT NOT NULL,        -- private.* table affected
  record_id        TEXT NOT NULL,        -- PK of affected row cast to text
  old_values       JSONB,               -- pre-write snapshot (null for inserts)
  new_values       JSONB                -- post-write snapshot (null for deletes)
);

CREATE INDEX audit_log_org_recorded_idx   ON private.audit_log (organisation_id, recorded_at DESC);
CREATE INDEX audit_log_actor_recorded_idx ON private.audit_log (actor_user_id, recorded_at DESC);

-- Tamper prevention: raise exception on any attempt to UPDATE or DELETE rows.
CREATE OR REPLACE FUNCTION private.audit_log_immutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log rows are immutable';
END;
$$;

CREATE TRIGGER audit_log_no_update
  BEFORE UPDATE ON private.audit_log
  FOR EACH ROW EXECUTE FUNCTION private.audit_log_immutable();

CREATE TRIGGER audit_log_no_delete
  BEFORE DELETE ON private.audit_log
  FOR EACH ROW EXECUTE FUNCTION private.audit_log_immutable();

-- Grant INSERT to service_role only. No UPDATE, no DELETE for anyone.
REVOKE ALL ON private.audit_log FROM PUBLIC;
GRANT INSERT ON private.audit_log TO service_role;
GRANT USAGE  ON SEQUENCE private.audit_log_id_seq TO service_role;
