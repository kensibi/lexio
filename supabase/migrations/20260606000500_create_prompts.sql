CREATE TABLE private.prompts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid         NOT NULL REFERENCES private.organisations(id),
  created_by      uuid         NOT NULL REFERENCES private.users(id),
  slug            varchar(200) NOT NULL,
  name            varchar(255) NOT NULL,
  description     text,
  tags            text[],
  is_public       boolean      NOT NULL DEFAULT false,
  created_at      timestamptz  NOT NULL DEFAULT now(),
  updated_at      timestamptz  NOT NULL DEFAULT now(),
  deleted_at      timestamptz,

  CONSTRAINT prompts_slug_format CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,198}$')
);

CREATE UNIQUE INDEX prompts_org_slug_active_idx
  ON private.prompts (organisation_id, slug)
  WHERE deleted_at IS NULL;

CREATE INDEX prompts_tags_idx
  ON private.prompts USING GIN (tags);

CREATE INDEX prompts_fts_idx
  ON private.prompts USING GIN (
    to_tsvector('english', name || ' ' || COALESCE(description, ''))
  );

CREATE TRIGGER prompts_updated_at
  BEFORE UPDATE ON private.prompts
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
