CREATE TABLE IF NOT EXISTS private.test_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES private.organisations(id),
  created_by_user_id uuid REFERENCES private.users(id),
  created_by_api_key_id uuid REFERENCES private.api_keys(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','complete','failed')),
  model_ids text[] NOT NULL DEFAULT '{}',
  comparison_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS test_runs_org_idx ON private.test_runs (organisation_id);
