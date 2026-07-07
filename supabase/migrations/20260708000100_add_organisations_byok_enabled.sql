ALTER TABLE private.organisations
  ADD COLUMN IF NOT EXISTS byok_enabled boolean NOT NULL DEFAULT false;
