-- Groq retired llama-3.1-8b-instant and llama-3.3-70b-versatile on 2026-08-16
-- for non-enterprise tiers (replacements: openai/gpt-oss-20b, openai/gpt-oss-120b).
-- Groq returns 404 for the retired ids, so BYOK Groq comparisons failed.
-- Add the replacement models and deactivate the retired ones. Data only, idempotent.
-- Unique key on private.model_configurations is model_id (model_configurations_model_id_idx).

INSERT INTO private.model_configurations (
  model_id, provider, display_name, invocation_url,
  auth_header_name, auth_header_prefix, request_format,
  response_output_path, response_input_tokens_path, response_output_tokens_path,
  input_cost_per_1k, output_cost_per_1k, context_window, max_output_tokens,
  supports_system_prompt, supports_streaming, extra_headers, extra_body_fields,
  is_active, last_refreshed_at
) VALUES
  ('openai/gpt-oss-20b', 'groq', 'GPT-OSS 20B (Groq)',
   'https://api.groq.com/openai/v1/chat/completions',
   'Authorization', 'Bearer', 'openai_chat',
   'choices.0.message.content', 'usage.prompt_tokens', 'usage.completion_tokens',
   0.000075, 0.0003, 131072, 65536,
   true, true, NULL, NULL, true, now()),
  ('openai/gpt-oss-120b', 'groq', 'GPT-OSS 120B (Groq)',
   'https://api.groq.com/openai/v1/chat/completions',
   'Authorization', 'Bearer', 'openai_chat',
   'choices.0.message.content', 'usage.prompt_tokens', 'usage.completion_tokens',
   0.00015, 0.0006, 131072, 65536,
   true, true, NULL, NULL, true, now())
ON CONFLICT (model_id) DO UPDATE SET
  provider = EXCLUDED.provider,
  display_name = EXCLUDED.display_name,
  invocation_url = EXCLUDED.invocation_url,
  input_cost_per_1k = EXCLUDED.input_cost_per_1k,
  output_cost_per_1k = EXCLUDED.output_cost_per_1k,
  context_window = EXCLUDED.context_window,
  max_output_tokens = EXCLUDED.max_output_tokens,
  is_active = true,
  last_refreshed_at = now(),
  updated_at = now();

UPDATE private.model_configurations
SET is_active = false, updated_at = now()
WHERE provider = 'groq'
  AND model_id IN ('llama-3.1-8b-instant', 'llama-3.3-70b-versatile')
  AND is_active;
