ALTER TABLE private.token_usage ALTER COLUMN api_key_id DROP NOT NULL;
ALTER TABLE private.token_usage ADD CONSTRAINT token_usage_key_or_user_check
  CHECK (api_key_id IS NOT NULL OR user_id IS NOT NULL);
