-- OpenRouter evaluator: add openrouter provider support and seed judge models

-- ── 1. Extend provider constraint to include openrouter ──────────────────────
ALTER TABLE private.model_configurations
  DROP CONSTRAINT IF EXISTS model_configurations_provider_valid;

ALTER TABLE private.model_configurations
  ADD CONSTRAINT model_configurations_provider_valid CHECK (
    provider IN ('anthropic', 'openai', 'google', 'self-hosted', 'openrouter')
  );

-- ── 2. Primary judge: deepseek/deepseek-chat-v4-free via OpenRouter ──────────
-- extra_headers carries the OpenRouter-required HTTP-Referer and X-Title fields.
-- invocation_url uses /chat/completions — OpenRouter is openai_chat compatible.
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
  extra_headers,
  is_active
) VALUES (
  'deepseek/deepseek-chat-v4-free',
  'openrouter',
  'DeepSeek V4 Flash (OpenRouter)',
  'https://openrouter.ai/api/v1/chat/completions',
  'Authorization',
  'Bearer',
  'openai_chat',
  'choices.0.message.content',
  'usage.prompt_tokens',
  'usage.completion_tokens',
  0.00014,
  0.00028,
  65536,
  512,
  true,
  false,
  '{"HTTP-Referer": "https://lexio.app", "X-Title": "Lexio Evaluator"}',
  true
) ON CONFLICT DO NOTHING;

-- ── 3. Consensus fallback: openai/gpt-4o-mini via OpenRouter ─────────────────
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
  extra_headers,
  is_active
) VALUES (
  'openai/gpt-4o-mini',
  'openrouter',
  'GPT-4o Mini (OpenRouter)',
  'https://openrouter.ai/api/v1/chat/completions',
  'Authorization',
  'Bearer',
  'openai_chat',
  'choices.0.message.content',
  'usage.prompt_tokens',
  'usage.completion_tokens',
  0.00015,
  0.00060,
  128000,
  512,
  true,
  false,
  '{"HTTP-Referer": "https://lexio.app", "X-Title": "Lexio Evaluator"}',
  true
) ON CONFLICT DO NOTHING;
