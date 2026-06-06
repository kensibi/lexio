CREATE TABLE private.comparisons (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id       uuid        NOT NULL REFERENCES private.organisations(id),
  created_by_user_id    uuid        REFERENCES private.users(id),
  created_by_api_key_id uuid        NOT NULL REFERENCES private.api_keys(id),
  prompt_version_id     uuid        REFERENCES private.prompt_versions(id),
  raw_prompt_text       text,
  variable_values       jsonb       NOT NULL DEFAULT '{}',
  model_ids             text[]      NOT NULL,
  eval_criteria         jsonb       NOT NULL DEFAULT '[]',
  status                varchar(50) NOT NULL DEFAULT 'pending',
  created_at            timestamptz NOT NULL DEFAULT now(),
  completed_at          timestamptz,

  CONSTRAINT comparisons_status_valid CHECK (
    status IN ('pending','running','complete','failed')
  ),
  CONSTRAINT comparisons_prompt_source CHECK (
    prompt_version_id IS NOT NULL OR raw_prompt_text IS NOT NULL
  )
);

CREATE INDEX comparisons_org_status_created_idx
  ON private.comparisons (organisation_id, status, created_at DESC);
