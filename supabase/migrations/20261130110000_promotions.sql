-- Promote / rollback of prompt versions for CI/CD and MCP.
--
--  * api_keys: new `promote` scope and an optional per-prompt allowlist.
--  * promotion_events: immutable history of every promotion and rollback.
--  * idempotency_keys: replay store for Idempotency-Key (24 h).
--  * private.promote_version_for_org / private.rollback_prompt_for_org:
--    one atomic operation each, under a row lock on the prompt, scoped to an org.
--
-- Error contract (RAISE with custom SQLSTATEs; the backend maps them to HTTP):
--   LX404 prompt_not_found        LX405 version_not_found
--   LX409 stale_expected_version  (DETAIL = the live version number, '' when none)
--   LX410 no_rollback_target

-- ── Key scopes and allowlist ────────────────────────────────────────────────
ALTER TABLE private.api_keys DROP CONSTRAINT IF EXISTS api_keys_scopes_valid;
ALTER TABLE private.api_keys ADD CONSTRAINT api_keys_scopes_valid
  CHECK (scopes <@ ARRAY['read', 'write', 'admin', 'promote']::text[]);

ALTER TABLE private.api_keys ADD COLUMN IF NOT EXISTS allowed_prompt_ids uuid[];
ALTER TABLE private.api_keys DROP CONSTRAINT IF EXISTS api_keys_allowed_prompts_nonempty;
ALTER TABLE private.api_keys ADD CONSTRAINT api_keys_allowed_prompts_nonempty
  CHECK (allowed_prompt_ids IS NULL OR cardinality(allowed_prompt_ids) > 0);

COMMENT ON COLUMN private.api_keys.allowed_prompt_ids IS
  'NULL = the key may act on every prompt in its org; otherwise only on these prompts.';

-- The dashboard lists keys through this view; expose the allowlist (new column last,
-- everything else unchanged, so existing grants and consumers are untouched).
CREATE OR REPLACE VIEW api.my_api_keys AS
SELECT
  k.id,
  k.name,
  k.key_prefix,
  k.scopes,
  k.byok_provider,
  (k.byok_provider IS NOT NULL) AS is_byok,
  k.last_used_at,
  k.expires_at,
  k.revoked_at,
  k.created_at,
  k.allowed_prompt_ids
FROM private.api_keys k
WHERE k.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
  AND k.revoked_at IS NULL
  AND k.name NOT LIKE '__byok__%';

-- ── Promotion history ───────────────────────────────────────────────────────
-- No foreign keys to prompts/versions on purpose: history must survive deletes.
CREATE TABLE private.promotion_events (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq                 bigint GENERATED ALWAYS AS IDENTITY,
  org_id              uuid NOT NULL REFERENCES private.organisations(id) ON DELETE CASCADE,
  prompt_id           uuid NOT NULL,
  kind                text NOT NULL CHECK (kind IN ('promote', 'rollback')),
  from_version_id     uuid,
  from_version_number integer,
  to_version_id       uuid NOT NULL,
  to_version_number   integer NOT NULL,
  actor_type          text NOT NULL CHECK (actor_type IN ('user', 'api_key')),
  actor_id            text,
  api_key_id          uuid,
  request_id          text,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX promotion_events_prompt_seq_idx ON private.promotion_events (prompt_id, seq DESC);
CREATE INDEX promotion_events_org_created_idx ON private.promotion_events (org_id, created_at DESC);

ALTER TABLE private.promotion_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.promotion_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON private.promotion_events TO service_role;

-- ── Idempotency store ───────────────────────────────────────────────────────
CREATE TABLE private.idempotency_keys (
  org_id       uuid NOT NULL REFERENCES private.organisations(id) ON DELETE CASCADE,
  key          text NOT NULL,
  route        text NOT NULL,
  request_hash text NOT NULL,
  status_code  integer NOT NULL,
  response     jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, key, route)
);

CREATE INDEX idempotency_keys_created_idx ON private.idempotency_keys (created_at);

ALTER TABLE private.idempotency_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.idempotency_keys FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON private.idempotency_keys TO service_role;

CREATE OR REPLACE FUNCTION private.purge_idempotency_keys()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, pg_temp
AS $$
DECLARE
  v_deleted integer;
BEGIN
  WITH gone AS (
    DELETE FROM private.idempotency_keys WHERE created_at < now() - interval '24 hours' RETURNING 1
  )
  SELECT count(*)::int INTO v_deleted FROM gone;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION private.purge_idempotency_keys() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.purge_idempotency_keys() TO service_role;

-- ── Shared switch: validates, applies and records one change ────────────────
-- Internal. The caller has already locked the prompt row (FOR UPDATE) and
-- verified it belongs to p_org_id.
CREATE OR REPLACE FUNCTION private._switch_stable(
  p_org_id      uuid,
  p_prompt_id   uuid,
  p_target_id   uuid,
  p_kind        text,
  p_actor_type  text,
  p_actor_id    text,
  p_api_key_id  uuid,
  p_request_id  text,
  p_expected    integer,
  p_dry_run     boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, pg_temp
AS $$
DECLARE
  v_to_num  integer;
  v_cur_id  uuid;
  v_cur_num integer;
  v_event   uuid;
  v_from    jsonb;
  v_to      jsonb;
  v_base    jsonb;
BEGIN
  SELECT version_number INTO v_to_num
    FROM private.prompt_versions WHERE id = p_target_id AND prompt_id = p_prompt_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'version_not_found' USING ERRCODE = 'LX405';
  END IF;

  SELECT id, version_number INTO v_cur_id, v_cur_num
    FROM private.prompt_versions WHERE prompt_id = p_prompt_id AND is_stable;

  v_from := CASE WHEN v_cur_id IS NULL THEN NULL
                 ELSE jsonb_build_object('id', v_cur_id, 'version_number', v_cur_num) END;
  v_to   := jsonb_build_object('id', p_target_id, 'version_number', v_to_num);
  v_base := jsonb_build_object(
    'prompt_id', p_prompt_id, 'action', p_kind, 'from', v_from, 'to', v_to, 'event_id', NULL
  );

  -- Already live: the wanted state holds, whatever the caller expected. Checked BEFORE the
  -- expectation so a retry of a promotion that already happened (its expectation is now stale
  -- because the promotion itself moved the live version) is a no-op, not a conflict.
  IF v_cur_id IS NOT DISTINCT FROM p_target_id THEN
    RETURN v_base || jsonb_build_object('changed', false, 'already_live', true, 'dry_run', coalesce(p_dry_run, false));
  END IF;

  IF p_expected IS NOT NULL AND v_cur_num IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'stale_expected_version'
      USING ERRCODE = 'LX409', DETAIL = coalesce(v_cur_num::text, '');
  END IF;

  IF p_dry_run THEN
    RETURN v_base || jsonb_build_object('changed', false, 'already_live', false, 'dry_run', true);
  END IF;

  UPDATE private.prompt_versions SET is_stable = false WHERE prompt_id = p_prompt_id AND is_stable;
  UPDATE private.prompt_versions SET is_stable = true  WHERE id = p_target_id;

  INSERT INTO private.promotion_events (
    org_id, prompt_id, kind, from_version_id, from_version_number,
    to_version_id, to_version_number, actor_type, actor_id, api_key_id, request_id
  ) VALUES (
    p_org_id, p_prompt_id, p_kind, v_cur_id, v_cur_num,
    p_target_id, v_to_num, p_actor_type, p_actor_id, p_api_key_id, p_request_id
  ) RETURNING id INTO v_event;

  RETURN (v_base || jsonb_build_object('changed', true, 'already_live', false, 'dry_run', false))
         || jsonb_build_object('event_id', v_event);
END;
$$;

REVOKE ALL ON FUNCTION private._switch_stable(uuid, uuid, uuid, text, text, text, uuid, text, integer, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

-- ── Promote ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION private.promote_version_for_org(
  p_org_id      uuid,
  p_prompt_id   uuid,
  p_version_id  uuid,
  p_actor_type  text,
  p_actor_id    text,
  p_api_key_id  uuid,
  p_request_id  text,
  p_expected_current_version integer DEFAULT NULL,
  p_dry_run     boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM private.prompts
   WHERE id = p_prompt_id AND organisation_id = p_org_id AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'prompt_not_found' USING ERRCODE = 'LX404';
  END IF;

  RETURN private._switch_stable(
    p_org_id, p_prompt_id, p_version_id, 'promote',
    p_actor_type, p_actor_id, p_api_key_id, p_request_id,
    p_expected_current_version, p_dry_run
  );
END;
$$;

REVOKE ALL ON FUNCTION private.promote_version_for_org(uuid, uuid, uuid, text, text, uuid, text, integer, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.promote_version_for_org(uuid, uuid, uuid, text, text, uuid, text, integer, boolean)
  TO service_role;

-- ── Rollback ────────────────────────────────────────────────────────────────
-- Default target: the version that was live before the latest *promotion* of the
-- current live version. If the latest event for it is itself a rollback (or the
-- previous version is gone) there is no automatic target (LX410), so repeating a
-- rollback can never toggle back to the version that was rolled back from.
CREATE OR REPLACE FUNCTION private.rollback_prompt_for_org(
  p_org_id      uuid,
  p_prompt_id   uuid,
  p_to_version_number integer,
  p_actor_type  text,
  p_actor_id    text,
  p_api_key_id  uuid,
  p_request_id  text,
  p_expected_current_version integer DEFAULT NULL,
  p_dry_run     boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, pg_temp
AS $$
DECLARE
  v_cur_id  uuid;
  v_target  uuid;
  v_kind    text;
  v_from_id uuid;
BEGIN
  PERFORM 1 FROM private.prompts
   WHERE id = p_prompt_id AND organisation_id = p_org_id AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'prompt_not_found' USING ERRCODE = 'LX404';
  END IF;

  IF p_to_version_number IS NOT NULL THEN
    SELECT id INTO v_target FROM private.prompt_versions
     WHERE prompt_id = p_prompt_id AND version_number = p_to_version_number;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'version_not_found' USING ERRCODE = 'LX405';
    END IF;
  ELSE
    SELECT id INTO v_cur_id FROM private.prompt_versions WHERE prompt_id = p_prompt_id AND is_stable;
    SELECT kind, from_version_id INTO v_kind, v_from_id
      FROM private.promotion_events
     WHERE prompt_id = p_prompt_id AND to_version_id = v_cur_id
     ORDER BY seq DESC LIMIT 1;
    IF v_kind IS DISTINCT FROM 'promote' OR v_from_id IS NULL THEN
      RAISE EXCEPTION 'no_rollback_target' USING ERRCODE = 'LX410';
    END IF;
    SELECT id INTO v_target FROM private.prompt_versions
     WHERE id = v_from_id AND prompt_id = p_prompt_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'no_rollback_target' USING ERRCODE = 'LX410';
    END IF;
  END IF;

  RETURN private._switch_stable(
    p_org_id, p_prompt_id, v_target, 'rollback',
    p_actor_type, p_actor_id, p_api_key_id, p_request_id,
    p_expected_current_version, p_dry_run
  );
END;
$$;

REVOKE ALL ON FUNCTION private.rollback_prompt_for_org(uuid, uuid, integer, text, text, uuid, text, integer, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.rollback_prompt_for_org(uuid, uuid, integer, text, text, uuid, text, integer, boolean)
  TO service_role;

-- ── Close the legacy direct path ────────────────────────────────────────────
-- api.promote_version was callable by every signed-in user straight through the
-- Data API (no role check, no history, no webhook). The dashboard now promotes
-- through the backend, which uses the functions above; nothing calls this one.
DO $$
BEGIN
  IF to_regprocedure('api.promote_version(uuid)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION api.promote_version(uuid) FROM PUBLIC, anon, authenticated;
  END IF;
END;
$$;

-- ── Hourly purge of expired idempotency keys ────────────────────────────────
CREATE EXTENSION IF NOT EXISTS pg_cron;

DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'lexio-idempotency-purge';
END;
$$;

SELECT cron.schedule(
  'lexio-idempotency-purge',
  '45 * * * *',
  $cron$ select private.purge_idempotency_keys(); $cron$
);
