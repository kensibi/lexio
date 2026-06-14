DROP VIEW IF EXISTS api.my_comparison_results;
CREATE VIEW api.my_comparison_results AS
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
  cr.safety_status,
  cr.pii_redacted,
  cr.raw_output_stored,
  cr.created_at
FROM private.comparison_results cr
JOIN private.comparisons c ON c.id = cr.comparison_id
WHERE c.organisation_id = (auth.jwt() -> 'app_metadata' ->> 'organisation_id')::uuid;
