CREATE TABLE private.api_keys (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id     uuid        NOT NULL REFERENCES private.organisations(id),
  created_by          uuid        NOT NULL REFERENCES private.users(id),
  name                varchar(255) NOT NULL,
  key_prefix          varchar(12)  NOT NULL,
  key_hash            varchar(64)  NOT NULL,
  scopes              text[]       NOT NULL DEFAULT ARRAY['read'],
  byok_provider       varchar(50),
  byok_encrypted_key  text,
  byok_key_version    integer      NOT NULL DEFAULT 1,
  last_used_at        timestamptz,
  expires_at          timestamptz,
  revoked_at          timestamptz,
  created_at          timestamptz  NOT NULL DEFAULT now(),

  CONSTRAINT api_keys_byok_provider_valid CHECK (
    byok_provider IS NULL OR byok_provider IN ('anthropic','openai','google')
  ),
  CONSTRAINT api_keys_scopes_valid CHECK (
    scopes <@ ARRAY['read','write','admin']::text[]
  )
);

CREATE UNIQUE INDEX api_keys_key_hash_idx   ON private.api_keys (key_hash);
CREATE INDEX        api_keys_org_active_idx ON private.api_keys (organisation_id)
  WHERE revoked_at IS NULL;
