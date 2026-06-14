-- Evaluator module: self-hosted judge model support
-- Adds eval_model_id + eval_prompt_version_id to comparisons,
-- eval_token_usage table for separate billing, and seeds the
-- self-hosted Phi-3.5 Mini judge model configuration.

-- ── 1. Relax provider CHECK to allow self-hosted models ─────────────────────
ALTER TABLE private.model_configurations
  DROP CONSTRAINT IF EXISTS model_configurations_provider_valid;

ALTER TABLE private.model_configurations
  ADD CONSTRAINT model_configurations_provider_valid CHECK (
    provider IN ('anthropic', 'openai', 'google', 'self-hosted')
  );

-- ── 2. Eval columns on comparisons ──────────────────────────────────────────
ALTER TABLE private.comparisons
  ADD COLUMN IF NOT EXISTS eval_model_id varchar(100),
  ADD COLUMN IF NOT EXISTS eval_prompt_version_id uuid REFERENCES private.prompt_versions(id);

-- ── 3. eval_token_usage table ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS private.eval_token_usage (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id  uuid          NOT NULL REFERENCES private.organisations(id),
  comparison_id    uuid          NOT NULL REFERENCES private.comparisons(id),
  result_id        uuid          NOT NULL REFERENCES private.comparison_results(id),
  model_id         varchar(100)  NOT NULL,
  input_tokens     integer       NOT NULL DEFAULT 0,
  output_tokens    integer       NOT NULL DEFAULT 0,
  cost_usd         numeric(12,8) NOT NULL DEFAULT 0,
  created_at       timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (result_id)
);

CREATE INDEX IF NOT EXISTS eval_token_usage_org_idx
  ON private.eval_token_usage (organisation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS eval_token_usage_comparison_idx
  ON private.eval_token_usage (comparison_id);

-- ── 4. api.my_eval_usage view ────────────────────────────────────────────────
DROP VIEW IF EXISTS api.my_eval_usage;
CREATE VIEW api.my_eval_usage AS
SELECT
  date_trunc('day', created_at) AS usage_date,
  model_id,
  SUM(input_tokens)              AS input_tokens,
  SUM(output_tokens)             AS output_tokens,
  SUM(cost_usd)                  AS cost_usd
FROM private.eval_token_usage
WHERE organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
GROUP BY date_trunc('day', created_at), model_id
ORDER BY usage_date DESC;

-- ── 5. Seed self-hosted judge model configuration ────────────────────────────
-- invocation_url is a placeholder — set SELF_HOSTED_JUDGE_URL env var or
-- update this row to point at your deployed Ollama / llama.cpp endpoint.
INSERT INTO private.model_configurations (
  model_id,
  provider,
  display_name,
  invocation_url,
  auth_header_name,
  auth_header_prefix,
  request_format,
  response_output_path,
  response_input_tokens_path,
  response_output_tokens_path,
  input_cost_per_1k,
  output_cost_per_1k,
  context_window,
  max_output_tokens,
  supports_system_prompt,
  supports_streaming,
  is_active
) VALUES (
  'phi35-eval-v1',
  'self-hosted',
  'Phi-3.5 Mini Eval (self-hosted)',
  'http://localhost:11434/v1/chat/completions',
  'Authorization',
  'Bearer',
  'openai_chat',
  'choices.0.message.content',
  'usage.prompt_tokens',
  'usage.completion_tokens',
  0,
  0,
  131072,
  512,
  true,
  false,
  true
) ON CONFLICT DO NOTHING;
