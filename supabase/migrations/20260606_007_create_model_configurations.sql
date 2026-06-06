CREATE TABLE private.model_configurations (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  model_id                    varchar(100) NOT NULL,
  provider                    varchar(50)  NOT NULL,
  display_name                varchar(255) NOT NULL,
  invocation_url              varchar(500) NOT NULL,
  auth_header_name            varchar(100) NOT NULL,
  auth_header_prefix          varchar(50),
  request_format              varchar(50)  NOT NULL,
  response_output_path        varchar(200) NOT NULL,
  response_input_tokens_path  varchar(200) NOT NULL,
  response_output_tokens_path varchar(200) NOT NULL,
  input_cost_per_1k           numeric(10,8) NOT NULL,
  output_cost_per_1k          numeric(10,8) NOT NULL,
  context_window              integer      NOT NULL,
  max_output_tokens           integer      NOT NULL,
  supports_system_prompt      boolean      NOT NULL DEFAULT true,
  supports_streaming          boolean      NOT NULL DEFAULT true,
  extra_headers               jsonb,
  extra_body_fields           jsonb,
  is_active                   boolean      NOT NULL DEFAULT true,
  last_refreshed_at           timestamptz  NOT NULL DEFAULT now(),
  created_at                  timestamptz  NOT NULL DEFAULT now(),
  updated_at                  timestamptz  NOT NULL DEFAULT now(),

  CONSTRAINT model_configurations_provider_valid CHECK (
    provider IN ('anthropic','openai','google')
  ),
  CONSTRAINT model_configurations_request_format_valid CHECK (
    request_format IN ('anthropic_messages','openai_chat','google_generate')
  )
);

CREATE UNIQUE INDEX model_configurations_model_id_idx
  ON private.model_configurations (model_id);

CREATE INDEX model_configurations_provider_active_idx
  ON private.model_configurations (provider, is_active);

CREATE TRIGGER model_configurations_updated_at
  BEFORE UPDATE ON private.model_configurations
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
