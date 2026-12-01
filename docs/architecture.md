# Architecture

Current as of 2026-11-28. This replaces the earlier backend and UI implementation logs, which described the retired Edge Function and Oracle VM architecture.

## Overview

```
Browser / SDK / CLI
   │
   ├─► lexio.studio        Next.js 16 on Vercel (project `lexio`)
   │       ├─ auth + reads:   Supabase (RLS-scoped api.* views)
   │       └─ mutations:      api.lexio.studio
   │
   └─► api.lexio.studio    FastAPI on Vercel Functions (project `lexio-backend`, region dub1)
           ├─ Supabase Postgres  – private schema (tables), api schema (views + user-JWT functions), Vault, Auth
           ├─ Vercel Queues      – async jobs (topic `lexio-jobs`, consumer `app/queue_consumer.py`)
           ├─ Upstash Redis      – rate limits, quota flag, model-config cache (optional, fails open)
           ├─ LLM providers      – the organisation's own keys, for comparisons
           └─ Vercel AI Gateway  – the judge model for scoring

Supabase pg_cron + pg_net ─► GET api.lexio.studio/internal/cron/{job}  (bearer INTERNAL_JOB_SECRET from Vault)
GitHub Actions (deploy-production.yml) ─► migrations, Edge Functions, email templates, Vercel deploys
```

Supabase Edge Functions are no longer on the request path. Two remain in `supabase/functions/`: `health-check` (daily probe, below) and the legacy `on-user-signup`, which a database trigger has replaced. `supabase/config.toml` still lists several functions that no longer exist.

## Authentication and authorization

Two credential types share the `get_any_context` dependency (`backend/app/auth/dependencies.py`):

- **User JWT**: Supabase session token, verified against the project's JWKS (ES256, audience `authenticated`). The organisation and role come from the token's `app_metadata` (`organisation_id`, `org_role`). Yields `UserContext`.
- **API key**: `x-api-key: lx_live_...`, looked up by SHA-256 hash in `private.api_keys`, ignoring revoked keys. Yields `ApiKeyContext` with the key's scopes (`read`, `write`, `admin`). Mutating SDK routes check for `write`.

`get_user_context` accepts JWTs only. `require_role(...)` enforces `owner > admin > member > viewer`. Dashboard routes (`/dashboard/*`) are JWT-only; SDK routes (`/sdk/*`) accept either. The exception is the suggestion routes (`/dashboard/suggestions*`), which accept either and use `get_unrestricted_context`, so a prompt-restricted key gets 403. `generate`, `apply` and `feedback` also call `require_write_access`: a JWT user below `member`, or an API key without the `write` scope, gets 403; listing suggestions stays readable by viewers and read-only keys.

Sign-in methods: email/password, Google and GitHub through Supabase Auth, with the redirect handled by `frontend/app/(auth)/callback/route.ts`.

**Sign-up provisioning** is a Postgres trigger, not application code: `on_auth_user_created` (BEFORE INSERT on `auth.users`) runs `private.handle_new_auth_user()`, which creates an organisation (free plan, 500,000 token limit), the owner row in `private.users`, and stamps `organisation_id` / `org_role` into the user's `app_metadata`. If that function raises, sign-up fails with "Database error saving new user". `private.users.email` is unique, so a leftover row for the same email also blocks sign-up.

Two Supabase client helpers exist in `backend/app/auth/dependencies.py`: `_service_client()` (service role, bypasses RLS; used for backend reads and writes, always filtered by the caller's organisation) and `_user_client(jwt)` (RLS-enforced, used for RPCs that must run as the user, such as `api.promote_version` and `api.revoke_api_key`). RPCs in the `api` schema must be called with `.schema("api")`.

## Data model

All application tables are in the `private` schema. The `api` schema exposes read-only `my_*` views scoped to the caller's organisation through the JWT, plus functions that run as the user.

**Who can reach what.** `private` is listed in the project's exposed schemas (`pgrst.db_schemas = public, private, api`) because the backend reads and writes it through PostgREST with the service role. So the control that keeps one organisation out of another's data is **privileges, not row level security alone**: the client roles `anon` and `authenticated` have no privileges on any table, view or sequence in `private` (migration `20261130120000_close_private_schema_exposure.sql`). Browsers read only `api.my_*` views (which run as their owner and filter on the JWT's `organisation_id`, and expose no secrets such as key hashes or webhook signing secrets) and call `SECURITY DEFINER` functions that check the organisation themselves. Every tenant table still has an org-scoped policy as a second layer. Before that migration signed-in users could read `private` tables directly (including a view that decrypts prompt templates), which is why this section exists. The rules for new objects are in `CLAUDE.md` (Database schema); how to re-verify access is in [`operations.md`](operations.md#checking-client-access-to-the-private-schema).

| Area | Tables |
|---|---|
| Tenancy | `organisations` (plan, `monthly_token_limit`, `retention_days` default 90, `byok_enabled`, …), `users` (unique email, role) |
| Prompts | `prompts` (slug, soft delete via `deleted_at`), `prompt_versions` (immutable; `user_prompt_template` is always empty) |
| Credentials | `api_keys` holds both Lexio API keys and, for rows named `__byok__<provider>`, the pointer to a provider key in Vault (`byok_vault_secret_id`) |
| Comparisons | `comparisons` (`pending → running → complete | failed`), `comparison_results` (output, tokens, cost, scores, `raw_output_stored`), `test_runs` |
| Delivery analytics | `sdk_invocations` (the log behind `GET /sdk/analytics/invocations`), `sdk_fetch_log` (older, unused by the backend) |
| Usage | `token_usage`, `eval_token_usage`, `billing_hourly_ledger` |
| Suggestions | `prompt_suggestions`, `suggestion_events` |
| Platform | `model_configurations` (see below), `rate_limit_overrides`, `notifications`, `webhooks`, `webhook_deliveries` |
| Audit | `audit_log` (written by `api.*` functions) and `audit_events` (written by the backend's `record_audit_event`) |
| Tracing | `api_request_log` (one row per request and per queue job, 30-day retention; see below) |
| Promotion | `promotion_events` (immutable history of promotions and rollbacks), `idempotency_keys` (24 h replay store for `Idempotency-Key`) |

`api` views: `my_prompts`, `my_prompt_versions`, `my_comparisons`, `my_comparison_results`, `my_api_keys`, `my_organisation`, `my_team_members`, `my_usage_summary`, `my_eval_usage`, `my_audit_log`, `my_audit_events` (owner/admin only; includes `actor_email`), `my_notifications`, `my_webhooks`, `available_models`.
`api` functions: `create_prompt`, `update_prompt`, `delete_prompt`, `restore_prompt`, `create_prompt_version`, `promote_version`, `revoke_api_key`, `update_member_role`, `remove_member`, `record_feedback`.

**Prompt storage.** Template text is encrypted in `vault.secrets`. Always read it through the `private.prompt_versions_with_template` view (column `template_text`) and write it with `private.create_prompt_version_with_vault(...)`. The dashboard prompt page gets decrypted templates from `GET /dashboard/prompts/{id}/versions`.

**Creating a prompt.** `POST /dashboard/prompts` accepts optional `tags` and an optional `initial_version` (`user_prompt_template`, `system_prompt`, `label`, `variable_definitions`). The prompt and its first version are created all-or-nothing: if applying tags or creating the version fails, the new prompt and any version row are hard-deleted and the call returns 502 ("Could not create the prompt; nothing was saved", or "...a partial prompt may remain — contact support" if the cleanup itself failed). Success returns 201 `{id}`, plus `version_id` when a version was created, and the backend's `prompt.create` / `prompt_version.create` audit events are written only after success. A rolled-back create records a `prompt.create_rolled_back` audit event (`slug`, `reason` `tags_failed` or `version_failed`, `prompt_deleted`, `tags_applied`; never template text).

**Model configuration.** `private.model_configurations` defines each runnable model: provider, `invocation_url`, auth header and prefix, `request_format` (`openai_chat`, `anthropic_messages` or `google_generate`), per-1k token costs and limits. Adding a model is a row insert (ship it as a migration). Active models today: Anthropic `claude-haiku-4-5-20251001`, DeepSeek `deepseek-chat` / `deepseek-reasoner`, Groq `openai/gpt-oss-20b` / `openai/gpt-oss-120b`, plus OpenRouter and self-hosted rows that cannot be run (see [known limitations](known-limitations.md)).

## Request flow: fetching a prompt

`GET /sdk/prompts?slug=&label=&tag=&version=` → authenticate → select the stable version (or the given label/tag/version) from `prompt_versions_with_template` filtered by organisation → return `{prompt_id, slug, version_id, version_number, label, template, variable_schema}` → log the call to `sdk_invocations` as a background task. `tag` is an alias of `label`.

## Request flow: comparison and scoring

```
POST /sdk/comparisons   (write scope; 1–5 models; optional eval_criteria)
  → insert comparisons row (pending) → enqueue run_comparison
run_comparison job (queue consumer, at-least-once, idempotent)
  → claim pending → running; for each model:
      resolve the organisation's provider key from Vault → call the provider per model_configurations
      → insert comparison_results (output, tokens, cost) → if eval_criteria: enqueue score_outputs
  → set status complete (any model succeeded) or failed, and completed_at
score_outputs job
  → judge model (settings GROQ_BASE_URL / GROQ_JUDGE_MODEL / GROQ_API_KEY; production points at the Vercel AI Gateway, `mistral/mistral-nemo`)
  → per-criterion score 1–5 with reasoning → write scores / composite_score
```

A database trigger (`comparison_result_notify`) fires on each result insert so the dashboard updates live over Supabase Realtime. `POST /sdk/tests` is the older multi-prompt endpoint: it runs synchronously, or queues when `async` is set or there are more than 4 prompt×model invocations.

The `deliver_webhook` job is enqueued by promotions and rollbacks (see [Promotion and rollback](#promotion-and-rollback)).

## Background jobs and schedules

Jobs are enqueued with `enqueue(name, **payload)` (`backend/app/queue.py`). `QUEUE_BACKEND` selects the transport: `vercel` (production, Vercel Queues), `arq` (Redis worker, local/legacy default) or `inline` (in-process, dev/tests). The allowlist is in `backend/app/jobs/dispatch.py`: `run_comparison`, `score_outputs`, `deliver_webhook`, `send_notification`, `refresh_model_configs`, `bust_rate_limit_cache`, `refresh_rate_limit_cache`. See [`vercel-jobs.md`](vercel-jobs.md).

Schedules run in Supabase `pg_cron` (Vercel Hobby only allows daily crons):

| Job | Schedule (UTC) | What it does |
|---|---|---|
| `lexio-send-notification` | every minute | `GET /internal/cron/send_notification`: claims pending `notifications` rows and sends them over SMTP (Resend) |
| `lexio-refresh-model-configs` | 00, 06, 12, 18 h | `GET /internal/cron/refresh_model_configs`: caches active model configs in Redis |
| `lexio-retention-purge` | 03:15 daily | SQL `private.purge_expired_outputs(5000)`: blanks `output_text` of comparison results older than the organisation's `retention_days`, sets `raw_output_stored = false`, writes a `retention.purge` audit event per organisation. Scores and metadata are kept. |
| `lexio-daily-health-check` | 08:00 daily | calls the `health-check` Edge Function, which probes `/health` and three auth-protected endpoints and emails a report (the only producer of `notifications` rows today) |

Internal routes (`/internal/*`) require a bearer token equal to `INTERNAL_JOB_SECRET` (or `CRON_SECRET`), kept in Vercel and mirrored in Vault as `lexio_cron_secret`; the secret rotates automatically every 90 days, checked weekly (see [`../ops/README.md`](../ops/README.md)).

## Promotion and rollback

Making a version live is one operation shared by the SDK routes, the dashboard button (admin role) and, later, MCP: `backend/app/services/promotion.py`.

```
POST /sdk/prompts/{ref}/promote | rollback          (ref = prompt id or slug)
  → check_access: resolve the prompt inside the caller's org (else 404), then
      API key: `promote` scope (else 403) and, if the key has `allowed_prompt_ids`, the prompt must be listed (else 404)
      user:    role admin or owner (else 403)
  → Idempotency-Key? replay the stored response (private.idempotency_keys, 24 h; same key + different body = 422)
  → private.promote_version_for_org / private.rollback_prompt_for_org   (SQL, one transaction)
      lock the prompt row (FOR UPDATE) → expected_current_version check (409) → no-op if already live
      → flip prompt_versions.is_stable → insert private.promotion_events
  → audit event prompt_version.promote|rollback (with request_id)  → enqueue deliver_webhook for subscribed webhooks
```

A key restricted to specific prompts (`allowed_prompt_ids`, only on `read`+`promote` keys) is confined to them: prompt fetch and list are filtered to the allowlist, and routes that expose org-wide data use `get_unrestricted_context`, which refuses such a key with 403. Promoting a version that is already live is a no-op (`changed: false`) and is decided *before* `expected_current_version` is compared, so a retry of a promotion that already happened is not reported as a conflict; the replay hash for `Idempotency-Key` ignores `expected_current_version` for the same reason (a CI re-run recomputes it).

Rollback with no target goes to the version that was live before the latest *promotion* of the current one; if the latest event is itself a rollback, or that version is gone, it is `409 no_rollback_target` (never a toggle back). Error codes from the SQL functions are custom SQLSTATEs (`LX404` prompt, `LX405` version, `LX409` stale expectation, `LX410` no rollback target) that the service maps to HTTP. `promotion_events` has no foreign keys to prompts or versions so history survives deletes. The old `api.promote_version` function (callable by any signed-in user through the Data API) is revoked.

Webhooks: event `prompt.stable.updated` with `action` `promote` or `rollback`. `deliver_webhook` signs the body (`HMAC-SHA256` over `"<timestamp>.<body>"`), refuses non-public addresses (`services/url_guard.py`), does not follow redirects, records every attempt in `webhook_deliveries`, and relies on the queue consumer for retries (up to 5 deliveries). Details for integrators: [`ci-promotion.md`](ci-promotion.md).

## Tracing and request log

Every HTTP request gets one `request_id`: the client's `X-Request-ID` if it matches `^[A-Za-z0-9_-]{1,64}$`, otherwise a generated UUID. It is returned in the `X-Request-ID` response header (also on 429s and 500s) and carried through the system:

- `TracingMiddleware` (`app/middleware/logging.py`, pure ASGI, outermost) prints one JSON log line per request (`request_id, method, route, status, duration_ms, org_id, actor_type, actor_id, key_prefix, error_code`) and, after the response, inserts a row into `private.api_request_log`. It logs the route template (or `unmatched`), never the raw path, query string, headers or bodies. `GET /health` is not recorded.
- Auth fills in the caller (`app/tracing.py`): user or API key, the org, and for API keys only the first 16 characters of the key. A rejected key (401) is recorded with that prefix, a null org and `error_code=invalid_api_key`.
- `record_audit_event` stamps `audit_events.request_id` from the current trace.
- `enqueue()` adds `request_id` (and the caller's `org_id`, when known) to the Vercel queue envelope (not the job payload). The consumer runs the job under that id and `run_job` writes a `JOB` row (`route = job:<name>`, status 200 or 500) to `api_request_log`. The legacy `arq` backend does not propagate the id.
- `GET /sdk/trace/{request_id}` (API key with a read/write/admin scope, or a member+ user) returns the org's request-log rows and audit events (without before/after payloads) for that id; anything else, including another org's id, is a 404.
- `api_request_log` is service-role only (RLS on, no policies). The hourly `lexio-request-log-purge` job deletes rows older than 30 days in batches.

## API usage dashboard

`/app/api-usage` (members and above) shows how many calls the organisation's API keys and SDKs made, how many succeeded and failed, and why. It reads `GET /dashboard/usage?range=24h|7d|30d&scope=sdk|all&api_key_id=&prompt=`, which calls `private.usage_summary` (service role only) with the organisation taken from the token, never from the query.

**Definitions.** A request counts when its `api_request_log` row has this organisation's `org_id`, is not a queue job (`method <> 'JOB'`) and, for the default `scope=sdk`, its route starts with `/sdk/`. *Succeeded* is status below 400. *Failed* is 400 and above, split into not allowed (401, 403), rate limited (429), bad request or not found (other 4xx) and Lexio error (5xx). Buckets are UTC hours (24h range, shown in local time) or UTC days (shown as UTC dates). Calls made by signed-in users (the dashboard's own `/sdk/comparisons` calls) have no API key and appear as "Signed-in users (dashboard)". Response time is the p50 and p95 of `latency_ms`.

**Only verified calls are attributed.** `org_id` is set only after a credential has been verified (API key hash lookup or JWT). A key prefix is shown in the UI, so it is never used to attribute a request: otherwise anyone could inject fake failures into another organisation's numbers. A 429 is attributed only when the rate limiter itself verifies the `x-api-key` (once per credential per window; the result is cached 120 s). Revoking a key writes a short-lived Redis marker (`lx:<env>:keyrevoked:<key id>`) that the limiter checks before using a cached attribution, so a revoked key stops being attributed at once instead of after the cache period. The page's key and prompt filters list every key and prompt, while the breakdown tables show only the top 20. Consequences, all shown on the page: calls with an unknown or wrong key, calls with a key that has been revoked (its hash is deleted from the Vault on revocation, so use cannot be verified) and unauthenticated calls belong to no organisation and appear nowhere. Retaining the hash on revoke would make revoked-key use visible; it is a follow-up.

`api_request_log` also records `prompt_slug` (only after the prompt is confirmed to be in the caller's organisation, or the validated slug of a `GET /sdk/prompts` request) and `sdk_version` (from the `X-Lexio-SDK-Version` header, `^[A-Za-z0-9._-]{1,32}$`). Rows are kept 30 days, so the longest range is 30 days. Check the function against hand counts with `supabase/tests/manual/usage.sql`.

## Rate limiting and quota

- **Per credential:** `RateLimitMiddleware` allows 60 requests per minute per API key or token (Redis `INCR` + `EXPIRE`; fails open if Redis is unavailable). It returns 429 with `Retry-After: 60`.
- **Monthly tokens:** `GET /sdk/quotas` reports the plan limit (500,000 on the free plan) and usage; test runs consult a Redis quota flag when Redis is available.
- The per-plan figures shown on the Usage page are hard-coded in the frontend and are not enforced by the backend.

## Frontend

Next.js App Router. Reads use the Supabase client against `api.my_*` views (session cookies via `@supabase/ssr`); every mutation goes through `lib/api.ts → callFunction()` to the FastAPI backend with the session JWT. `proxy.ts` redirects logged-out visitors from `/app/*` to `/login`. Route map and components: [`../frontend/CLAUDE.md`](../frontend/CLAUDE.md).

## Email

- **Auth emails** (confirmation, recovery): Supabase Auth with custom SMTP (Resend). Templates in `supabase/templates/` are pushed by the deploy pipeline.
- **Product notifications:** `private.notifications` rows delivered by the `send_notification` job. See [`notification-emails.md`](notification-emails.md).

## Deployment and environments

Single production environment. Merging to `main` runs `.github/workflows/deploy-production.yml`: pre-deploy checks → destructive-migration check → `supabase db push` → Edge Functions → email templates → smoke tests → backend and frontend deploys to Vercel with health checks. Details: [`operations.md`](operations.md).

Backend environment variables (names only; values live in Vercel): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_JWKS_URL`, `QUEUE_BACKEND`, `INTERNAL_JOB_SECRET`, `REDIS_URL` or the Upstash `REDIS_HOST_*` variables, `GROQ_API_KEY` / `GROQ_BASE_URL` / `GROQ_JUDGE_MODEL` (the judge settings, despite the name), `SMTP_*`, `ENVIRONMENT`. Template: `backend/.env.example`.
