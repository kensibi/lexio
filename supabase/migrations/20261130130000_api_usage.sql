-- API usage dashboard.
--
-- Part 1: two extra things the request log records so usage can be broken down.
--   prompt_slug  the prompt a request was about (validated slug; set only after the prompt is confirmed
--                to belong to the caller's organisation, or, for a plain prompt fetch, the requested slug)
--   sdk_version  the X-Lexio-SDK-Version header (validated), NULL for raw REST calls
-- Requests are attributed to an organisation ONLY from a verified credential (org_id is set by auth);
-- nothing here attributes by key prefix, which anyone who has seen the dashboard could forge.

ALTER TABLE private.api_request_log
  ADD COLUMN prompt_slug text,
  ADD COLUMN sdk_version text;
