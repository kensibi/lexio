CREATE TABLE private.prompt_versions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prompt_id            uuid         NOT NULL REFERENCES private.prompts(id),
  created_by           uuid         NOT NULL REFERENCES private.users(id),
  version_number       integer      NOT NULL,
  label                varchar(50)  NOT NULL DEFAULT 'draft',
  is_stable            boolean      NOT NULL DEFAULT false,
  system_prompt        text,
  user_prompt_template text         NOT NULL,
  variables            jsonb        NOT NULL DEFAULT '{}',
  model_hint           varchar(100),
  max_tokens           integer      CHECK (max_tokens > 0),
  temperature          numeric(3,2) CHECK (temperature BETWEEN 0 AND 2),
  top_p                numeric(3,2) CHECK (top_p BETWEEN 0 AND 1),
  metadata             jsonb        NOT NULL DEFAULT '{}',
  change_note          text,
  created_at           timestamptz  NOT NULL DEFAULT now(),

  CONSTRAINT prompt_versions_label_valid CHECK (label IN ('draft','stable','archived')),
  CONSTRAINT prompt_versions_unique_number UNIQUE (prompt_id, version_number)
);

-- Enforces only one stable version per prompt
CREATE UNIQUE INDEX prompt_versions_one_stable_idx
  ON private.prompt_versions (prompt_id)
  WHERE is_stable = true;

CREATE INDEX prompt_versions_prompt_label_idx
  ON private.prompt_versions (prompt_id, label);

CREATE INDEX prompt_versions_prompt_version_desc_idx
  ON private.prompt_versions (prompt_id, version_number DESC);
