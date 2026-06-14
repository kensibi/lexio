ALTER TABLE private.organisations
  ADD COLUMN IF NOT EXISTS raw_output_storage_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS retention_days integer NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS pii_redaction_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS safety_policy_level text NOT NULL DEFAULT 'standard'
    CHECK (safety_policy_level IN ('off','standard','strict'));

ALTER TABLE private.comparison_results
  ADD COLUMN IF NOT EXISTS safety_status text CHECK (safety_status IN ('safe','flagged','blocked')),
  ADD COLUMN IF NOT EXISTS pii_redacted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS raw_output_stored boolean NOT NULL DEFAULT true;
