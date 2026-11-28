-- Retire Groq models that Groq has deprecated/shut down.
-- Evidence: https://console.groq.com/docs/deprecations (checked 2026-11-28) lists
--   mixtral-8x7b-32768 (deprecated 03/20/25) and gemma2-9b-it (deprecated 10/08/25).
-- Data-only, idempotent; rows are kept (is_active=false), nothing deleted.
UPDATE private.model_configurations
SET is_active = false, updated_at = now()
WHERE provider = 'groq'
  AND model_id IN ('mixtral-8x7b-32768', 'gemma2-9b-it')
  AND is_active;
