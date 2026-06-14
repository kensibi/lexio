-- Add accounting_done column to comparison_results (missing from initial schema)
ALTER TABLE private.comparison_results
  ADD COLUMN IF NOT EXISTS accounting_done boolean NOT NULL DEFAULT false;

-- Add free OpenRouter models for evaluation
INSERT INTO private.model_configurations (
  model_id, provider, display_name, invocation_url,
  auth_header_name, auth_header_prefix, request_format,
  response_output_path, response_input_tokens_path, response_output_tokens_path,
  input_cost_per_1k, output_cost_per_1k, context_window, max_output_tokens,
  supports_system_prompt, extra_headers, is_active
) VALUES
  (
    'google/gemma-4-31b-it:free', 'openrouter', 'Gemma 4 31B (OpenRouter Free)',
    'https://openrouter.ai/api/v1/chat/completions',
    'Authorization', 'Bearer', 'openai_chat',
    'choices.0.message.content', 'usage.prompt_tokens', 'usage.completion_tokens',
    0, 0, 32768, 512, true,
    '{"X-Title":"Lexio Evaluator","HTTP-Referer":"https://lexio.app"}', true
  ),
  (
    'meta-llama/llama-3.1-8b-instruct:free', 'openrouter', 'Llama 3.1 8B (OpenRouter Free)',
    'https://openrouter.ai/api/v1/chat/completions',
    'Authorization', 'Bearer', 'openai_chat',
    'choices.0.message.content', 'usage.prompt_tokens', 'usage.completion_tokens',
    0, 0, 131072, 512, true,
    '{"X-Title":"Lexio Evaluator","HTTP-Referer":"https://lexio.app"}', true
  )
ON CONFLICT (model_id) DO NOTHING;

-- Retire stale DeepSeek model id that no longer exists on OpenRouter
UPDATE private.model_configurations
  SET is_active = false
  WHERE model_id = 'deepseek/deepseek-chat-v4-free';
