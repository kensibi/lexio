-- Reset transaction data for a fresh test environment.
-- Configuration records (organisations, users, api_keys, model_configurations,
-- prompts, prompt_versions, webhooks, rate_limit_overrides) are preserved.

BEGIN;

-- Dependent tables first to avoid FK violations
TRUNCATE TABLE private.webhook_deliveries        RESTART IDENTITY CASCADE;
TRUNCATE TABLE private.comparison_results        RESTART IDENTITY CASCADE;
TRUNCATE TABLE private.eval_token_usage          RESTART IDENTITY CASCADE;
TRUNCATE TABLE private.token_usage               RESTART IDENTITY CASCADE;
TRUNCATE TABLE private.sdk_fetch_log             RESTART IDENTITY CASCADE;
TRUNCATE TABLE private.billing_hourly_ledger     RESTART IDENTITY CASCADE;
TRUNCATE TABLE private.suggestion_events         RESTART IDENTITY CASCADE;
TRUNCATE TABLE private.prompt_suggestions        RESTART IDENTITY CASCADE;
TRUNCATE TABLE private.audit_log                 RESTART IDENTITY CASCADE;
TRUNCATE TABLE private.test_runs                 RESTART IDENTITY CASCADE;
TRUNCATE TABLE private.comparisons               RESTART IDENTITY CASCADE;

COMMIT;
