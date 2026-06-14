-- Add accounting_done flag to comparison_results so run-comparison can checkpoint
-- token accounting independently from the provider invocation stage.
-- This prevents double-billing on QStash retries.
ALTER TABLE private.comparison_results
  ADD COLUMN IF NOT EXISTS accounting_done boolean NOT NULL DEFAULT false;

-- Add unique constraint on token_usage(comparison_id, model_id) so retries can
-- use ON CONFLICT DO NOTHING instead of inserting duplicates.
-- Check if constraint already exists before adding to make migration idempotent.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'token_usage_comparison_model_unique'
      AND conrelid = 'private.token_usage'::regclass
  ) THEN
    ALTER TABLE private.token_usage
      ADD CONSTRAINT token_usage_comparison_model_unique
      UNIQUE (comparison_id, model_id);
  END IF;
END$$;

-- Add api_key_id column to token_usage if not yet present (needed for full audit trail).
-- The column is nullable so existing rows are unaffected.
ALTER TABLE private.token_usage
  ADD COLUMN IF NOT EXISTS api_key_id uuid REFERENCES private.api_keys(id);
