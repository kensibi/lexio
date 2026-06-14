CREATE TABLE IF NOT EXISTS private.prompt_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES private.organisations(id),
  comparison_id uuid REFERENCES private.comparisons(id),
  prompt_version_id uuid REFERENCES private.prompt_versions(id),
  revised_prompt_text text NOT NULL,
  revised_system_prompt text,
  rationale text NOT NULL,
  confidence numeric(3,2) CHECK (confidence BETWEEN 0 AND 1),
  estimated_token_direction text CHECK (estimated_token_direction IN ('lower','same','higher')),
  eval_model_id text,
  applied_version_id uuid REFERENCES private.prompt_versions(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS private.suggestion_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  suggestion_id uuid NOT NULL REFERENCES private.prompt_suggestions(id),
  event_type text NOT NULL CHECK (event_type IN ('viewed','previewed','applied','dismissed','feedback_positive','feedback_negative')),
  user_id uuid REFERENCES private.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
