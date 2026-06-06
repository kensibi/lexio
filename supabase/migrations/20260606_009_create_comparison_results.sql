CREATE TABLE private.comparison_results (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  comparison_id     uuid         NOT NULL REFERENCES private.comparisons(id),
  model_id          varchar(100) NOT NULL,
  invocation_source varchar(50)  NOT NULL,
  output_text       text         NOT NULL DEFAULT '',
  input_tokens      integer      NOT NULL,
  output_tokens     integer      NOT NULL,
  latency_ms        integer      NOT NULL,
  cost_usd          numeric(12,8) NOT NULL,
  scores            jsonb        NOT NULL DEFAULT '{}',
  composite_score   numeric(5,4),
  error_message     text,
  created_at        timestamptz  NOT NULL DEFAULT now(),

  CONSTRAINT comparison_results_invocation_source_valid CHECK (
    invocation_source IN ('platform','byok')
  ),
  CONSTRAINT comparison_results_unique_per_model UNIQUE (comparison_id, model_id)
);

CREATE INDEX comparison_results_comparison_score_idx
  ON private.comparison_results (comparison_id, composite_score DESC NULLS LAST);
