-- All views are SECURITY DEFINER and scoped to the calling user's organisation_id
-- extracted from their JWT via auth.jwt() -> app_metadata -> organisation_id.
-- Sensitive columns (key_hash, byok_vault_secret_id, invocation_url, signing_secret,
-- auth_header_name, auth_header_prefix, extra_headers, extra_body_fields) are
-- never included in any view.

CREATE OR REPLACE VIEW api.my_prompts AS
SELECT
  p.id,
  p.slug,
  p.name,
  p.description,
  p.tags,
  p.is_public,
  p.created_at,
  p.updated_at
FROM private.prompts p
WHERE p.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
  AND p.deleted_at IS NULL;

CREATE OR REPLACE VIEW api.my_prompt_versions AS
SELECT
  pv.id,
  pv.prompt_id,
  pv.version_number,
  pv.label,
  pv.is_stable,
  pv.system_prompt,
  pv.user_prompt_template,
  pv.variables,
  pv.model_hint,
  pv.max_tokens,
  pv.temperature,
  pv.top_p,
  pv.metadata,
  pv.change_note,
  pv.created_at
FROM private.prompt_versions pv
JOIN private.prompts p ON p.id = pv.prompt_id
WHERE p.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
  AND p.deleted_at IS NULL;

CREATE OR REPLACE VIEW api.my_comparisons AS
SELECT
  c.id,
  c.status,
  c.model_ids,
  c.eval_criteria,
  c.created_at,
  c.completed_at
FROM private.comparisons c
WHERE c.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid;

CREATE OR REPLACE VIEW api.my_comparison_results AS
SELECT
  cr.id,
  cr.comparison_id,
  cr.model_id,
  cr.invocation_source,
  cr.output_text,
  cr.input_tokens,
  cr.output_tokens,
  cr.latency_ms,
  cr.cost_usd,
  cr.scores,
  cr.composite_score,
  cr.error_message,
  cr.created_at
FROM private.comparison_results cr
JOIN private.comparisons c ON c.id = cr.comparison_id
WHERE c.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid;

CREATE OR REPLACE VIEW api.my_api_keys AS
SELECT
  k.id,
  k.name,
  k.key_prefix,
  k.scopes,
  k.byok_provider,
  k.last_used_at,
  k.expires_at,
  k.revoked_at,
  k.created_at
FROM private.api_keys k
WHERE k.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid;

CREATE OR REPLACE VIEW api.available_models AS
SELECT
  model_id,
  provider,
  display_name,
  input_cost_per_1k,
  output_cost_per_1k,
  context_window,
  max_output_tokens,
  supports_system_prompt
FROM private.model_configurations
WHERE is_active = true;

CREATE OR REPLACE VIEW api.my_usage_summary AS
SELECT
  date_trunc('day', recorded_at) AS usage_date,
  SUM(input_tokens)              AS input_tokens,
  SUM(output_tokens)             AS output_tokens,
  SUM(cost_usd)                  AS cost_usd
FROM private.token_usage
WHERE organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid
GROUP BY date_trunc('day', recorded_at)
ORDER BY usage_date DESC;

CREATE OR REPLACE VIEW api.my_webhooks AS
SELECT
  id,
  url,
  events,
  is_active,
  last_triggered_at,
  created_at
FROM private.webhooks
WHERE organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid;
