-- ONE-OFF DESTRUCTIVE CLEANUP: delete 3 orphaned accounts and all of their data.
--
-- Why: production auth.users is empty (all auth accounts were deleted earlier)
-- but private.users still holds 3 rows with no FK to auth.users. The BEFORE
-- INSERT trigger on_auth_user_created (private.handle_new_auth_user) inserts into
-- private.users, which has a UNIQUE index users_email_idx on email, so every
-- OAuth signup with one of these emails fails with "Database error saving new
-- user". The owner has decided to permanently delete these accounts and data.
--
-- Scope: strictly the hardcoded user / auth / organisation ids below.
--   sibimenon.ks@gmail.com        org 4387c2b0-e252-4829-bbcb-3ee80dcc694d
--   sibimenon@icloud.com          org e500cbec-bb70-4485-be15-c404c1e7446d
--   algae_candler_1h@icloud.com   org b4e7300a-10f2-496c-98f8-806ca2fd7aec
--
-- Safety / idempotency:
--   * A user is only targeted if its supabase_auth_id does NOT exist in
--     auth.users; if someone legitimately recreated the account, nothing is
--     touched. An org is only targeted if every user in it is a targeted user.
--   * Re-running after the rows are gone deletes nothing.
--   * Vault secrets are deleted only when referenced by the deleted
--     prompt_versions / api_keys rows (never by name; lexio_cron_secret is safe).
--   * private.audit_log is immutable (BEFORE UPDATE/DELETE triggers raise). The
--     organisation_id FK is ON DELETE SET NULL, which is an UPDATE and would be
--     blocked, so audit_log_no_update is disabled for the org delete only and
--     re-enabled in the same transaction. Audit rows are KEPT (org id nulled),
--     never deleted. audit_log_no_delete is not touched.
--   * No schema, function or trigger definitions are changed.

DO $$
DECLARE
  v_users  uuid[];
  v_orgs   uuid[];
  v_vault  uuid[];
BEGIN
  -- Targeted users: hardcoded (id, supabase_auth_id, org) triples with no auth account.
  SELECT coalesce(array_agg(u.id), '{}') INTO v_users
  FROM private.users u
  WHERE (u.id, u.supabase_auth_id, u.organisation_id) IN (
    ('69cc463b-5a3c-47a9-b4f8-66e087115be7'::uuid, 'f33f01d9-8bcf-4efc-b798-086e8e3a9ae4'::uuid, '4387c2b0-e252-4829-bbcb-3ee80dcc694d'::uuid),
    ('f11965b6-63c5-4c65-a7d8-9b66916c0dc5'::uuid, '8fab3066-3df0-4c1c-b8c7-50ce793204fb'::uuid, 'e500cbec-bb70-4485-be15-c404c1e7446d'::uuid),
    ('81f4a39a-4498-46fc-93c0-3aafe68cb4e0'::uuid, '75e1f619-12ee-44e3-9d67-92dd66346e23'::uuid, 'b4e7300a-10f2-496c-98f8-806ca2fd7aec'::uuid)
  )
  AND NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.id = u.supabase_auth_id);

  -- Targeted orgs: hardcoded ids whose users are all targeted users.
  SELECT coalesce(array_agg(o.id), '{}') INTO v_orgs
  FROM private.organisations o
  WHERE o.id IN (
    '4387c2b0-e252-4829-bbcb-3ee80dcc694d'::uuid,
    'e500cbec-bb70-4485-be15-c404c1e7446d'::uuid,
    'b4e7300a-10f2-496c-98f8-806ca2fd7aec'::uuid
  )
  AND NOT EXISTS (
    SELECT 1 FROM private.users u
    WHERE u.organisation_id = o.id AND u.id <> ALL (v_users)
  );

  IF cardinality(v_users) = 0 AND cardinality(v_orgs) = 0 THEN
    RETURN;  -- already cleaned up (or accounts legitimately recreated)
  END IF;

  -- Vault secrets owned by these orgs (collected before the referencing rows go).
  SELECT coalesce(array_agg(DISTINCT s), '{}') INTO v_vault
  FROM (
    SELECT pv.vault_secret_id AS s
      FROM private.prompt_versions pv
      JOIN private.prompts p ON p.id = pv.prompt_id
      WHERE p.organisation_id = ANY (v_orgs)
    UNION ALL
    SELECT ak.key_vault_id FROM private.api_keys ak WHERE ak.organisation_id = ANY (v_orgs)
    UNION ALL
    SELECT ak.byok_vault_secret_id FROM private.api_keys ak WHERE ak.organisation_id = ANY (v_orgs)
  ) x
  WHERE s IS NOT NULL;

  -- Leaf / child tables first.
  DELETE FROM private.suggestion_events
    WHERE user_id = ANY (v_users)
       OR suggestion_id IN (SELECT id FROM private.prompt_suggestions WHERE organisation_id = ANY (v_orgs));
  DELETE FROM private.eval_token_usage    WHERE organisation_id = ANY (v_orgs);
  DELETE FROM private.token_usage         WHERE organisation_id = ANY (v_orgs);
  DELETE FROM private.prompt_suggestions  WHERE organisation_id = ANY (v_orgs);
  DELETE FROM private.comparison_results
    WHERE comparison_id IN (SELECT id FROM private.comparisons WHERE organisation_id = ANY (v_orgs));
  DELETE FROM private.comparisons         WHERE organisation_id = ANY (v_orgs);
  DELETE FROM private.sdk_fetch_log       WHERE organisation_id = ANY (v_orgs);
  DELETE FROM private.sdk_invocations     WHERE org_id = ANY (v_orgs);
  DELETE FROM private.test_runs           WHERE organisation_id = ANY (v_orgs);
  DELETE FROM private.webhook_deliveries
    WHERE webhook_id IN (SELECT id FROM private.webhooks WHERE organisation_id = ANY (v_orgs));
  DELETE FROM private.webhooks            WHERE organisation_id = ANY (v_orgs);
  DELETE FROM private.notifications       WHERE organisation_id = ANY (v_orgs) OR recipient_user_id = ANY (v_users);
  DELETE FROM private.billing_hourly_ledger WHERE organisation_id = ANY (v_orgs);
  DELETE FROM private.rate_limit_overrides  WHERE organisation_id = ANY (v_orgs);

  -- Prompts and versions, then the vault secrets they pointed to.
  DELETE FROM private.prompt_versions
    WHERE prompt_id IN (SELECT id FROM private.prompts WHERE organisation_id = ANY (v_orgs));
  DELETE FROM private.prompts             WHERE organisation_id = ANY (v_orgs);
  DELETE FROM private.api_keys            WHERE organisation_id = ANY (v_orgs);
  DELETE FROM vault.secrets               WHERE id = ANY (v_vault);

  -- Users, then organisations. The audit_log SET NULL (an UPDATE) needs the
  -- immutability trigger off for this statement only; it is re-enabled below.
  DELETE FROM private.users WHERE id = ANY (v_users);

  ALTER TABLE private.audit_log DISABLE TRIGGER audit_log_no_update;
  DELETE FROM private.organisations WHERE id = ANY (v_orgs);
  ALTER TABLE private.audit_log ENABLE TRIGGER audit_log_no_update;
END
$$;
