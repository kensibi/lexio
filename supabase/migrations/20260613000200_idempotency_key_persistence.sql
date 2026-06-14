ALTER TABLE private.comparisons ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS comparisons_org_idempotency_key_idx
  ON private.comparisons (organisation_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
