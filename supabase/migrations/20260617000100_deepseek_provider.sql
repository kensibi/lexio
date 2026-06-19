-- Add DeepSeek as a first-class provider

-- ── 1. Extend model_configurations provider constraint ────────────────────────
ALTER TABLE private.model_configurations
  DROP CONSTRAINT IF EXISTS model_configurations_provider_valid;

ALTER TABLE private.model_configurations
  ADD CONSTRAINT model_configurations_provider_valid CHECK (
    provider IN ('anthropic', 'openai', 'google', 'openrouter', 'self-hosted', 'deepseek', 'groq')
  );

-- ── 2. Extend api_keys byok_provider constraint ───────────────────────────────
ALTER TABLE private.api_keys
  DROP CONSTRAINT IF EXISTS api_keys_byok_provider_valid;

ALTER TABLE private.api_keys
  ADD CONSTRAINT api_keys_byok_provider_valid CHECK (
    byok_provider IS NULL OR byok_provider IN ('anthropic', 'openai', 'google', 'openrouter', 'self-hosted', 'deepseek', 'groq')
  );

-- ── 3. Seed DeepSeek models ───────────────────────────────────────────────────
INSERT INTO private.model_configurations (
  model_id, provider, display_name,
  invocation_url,
  auth_header_name, auth_header_prefix,
  request_format,
  response_output_path, response_input_tokens_path, response_output_tokens_path,
  input_cost_per_1k, output_cost_per_1k,
  context_window, max_output_tokens,
  supports_system_prompt, supports_streaming,
  is_active
) VALUES
  (
    'deepseek-chat',
    'deepseek',
    'DeepSeek V3',
    'https://api.deepseek.com/v1/chat/completions',
    'Authorization', 'Bearer',
    'openai_chat',
    'choices.0.message.content',
    'usage.prompt_tokens',
    'usage.completion_tokens',
    0.00014, 0.00028,
    65536, 8192,
    true, true,
    true
  ),
  (
    'deepseek-reasoner',
    'deepseek',
    'DeepSeek R1',
    'https://api.deepseek.com/v1/chat/completions',
    'Authorization', 'Bearer',
    'openai_chat',
    'choices.0.message.content',
    'usage.prompt_tokens',
    'usage.completion_tokens',
    0.00055, 0.00219,
    65536, 8192,
    true, true,
    true
  )
ON CONFLICT DO NOTHING;
