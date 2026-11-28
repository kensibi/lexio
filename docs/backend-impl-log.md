# Backend Implementation Log

**Project:** Lexio — LLM Prompt Comparison Platform  
**Branch:** feature/initial  
**Last verified:** 2026-06-14  
**Local stack status:** 28 migrations applied; production Supabase project active at `onrhakwmnrvaushraxfv`.  
**Custom domain:** https://app.lexio.studio

---

## 1. Database Schema

All tables live in the `private` schema, invisible to PostgREST. The `api` schema exposes read-only views scoped to the calling user's organisation via JWT `app_metadata.organisation_id`. No raw `private` table is ever exposed.

### 1.1 Tables (14 total)

| Table | Purpose | Key constraints |
|---|---|---|
| `private.organisations` | Tenant root. Holds plan, monthly token limit, hard caps, Stripe customer ID. | PK uuid |
| `private.users` | Platform users linked to Supabase Auth. Stores role, last login, soft-delete. | FK → organisations |
| `private.api_keys` | SDK and BYOK keys. Stores key hash (not plaintext), prefix for display, scopes, BYOK provider + Supabase Vault secret ID. Provider-credential-only rows use name prefix `__byok__` and empty scopes. | FK → organisations, users |
| `private.rate_limit_overrides` | Per-org overrides for API rate limits (requests/min, requests/day). | UNIQUE on organisation_id |
| `private.prompts` | Prompt definitions with slug, name, tags, public flag, soft-delete. | FK → organisations, users |
| `private.prompt_versions` | Immutable versioned content rows. Stores template text, variable schema (jsonb), stable flag, tag array. | UNIQUE(prompt_id, version_number) |
| `private.model_configurations` | Data-driven provider config — invocation URL, auth header shape, request/response format, JSONPath extractors for output/tokens, per-token pricing, context window, capabilities. Adding a new model = one INSERT. | 23 columns |
| `private.comparisons` | One comparison job. Links org, optional user, optional API key, model_ids array, prompt version or raw text, variable values, status, completion timestamp. | FK → organisations |
| `private.comparison_results` | One row per (comparison, model) invocation. Stores output text, token counts (input/output), cost_usd, latency_ms, invocation_source (byok/platform), evaluator scores jsonb, accounting_done flag. | UNIQUE(comparison_id, model_id) |
| `private.token_usage` | Append-only ledger of every invocation's token consumption. Links to org, api_key, user, comparison, model, source, cost. | UNIQUE(comparison_id, model_id) — prevents double-accounting on retries |
| `private.sdk_fetch_log` | Lightweight log of every prompt fetch via SDK (org, key, prompt_version, timestamp). Used for SDK usage analytics. | |
| `private.billing_hourly_ledger` | Aggregated billing rows for Stripe metered reporting. One row per (org, hour). | UNIQUE(organisation_id, period_start) — idempotent upsert safe |
| `private.webhooks` | Org-registered webhook endpoints with event filter array and HMAC signing secret. | FK → organisations |
| `private.webhook_deliveries` | Delivery attempt log per webhook event — status, response code, attempt count, next retry time. | FK → webhooks |

### 1.1a New Edge Functions (added 2026-06-14)

| Function | Trigger | Purpose |
|---|---|---|
| `prompt-regression` | POST — write scope (`x-api-key`) | Synchronous regression check for CI/CD. Resolves stable + candidate prompt versions, invokes inference model against both in parallel per test case, scores outputs via shared evaluator, returns `{ passed, delta, baselineScore, candidateScore, results[] }`. Stateless — no DB writes, no QStash. Max 20 test cases. Used by `LexioRegressionClient` in TypeScript and Python SDKs. |

### 1.2 API Schema Views (10 total)

All views are `SECURITY DEFINER`, scoped to `auth.jwt() -> app_metadata ->> organisation_id`. Sensitive columns (key hashes, vault secret IDs, invocation URLs, signing secrets, auth header names) are never selected.

| View | Exposes |
|---|---|
| `api.my_organisation` | Plan, token limits, hard caps for the calling org |
| `api.my_team_members` | Users in the calling org (active only) |
| `api.my_api_keys` | Active (non-revoked) SDK keys — prefix, scopes, is_byok flag, last_used_at. Provider-credential rows (`__byok__` prefix) are excluded. |
| `api.my_prompts` | Prompts with computed status (stable/draft) and version_count |
| `api.my_prompt_versions` | Prompt version content and metadata |
| `api.my_comparisons` | Comparison jobs with duration_ms computed field |
| `api.my_comparison_results` | Results scoped to org's comparisons |
| `api.my_usage_summary` | Aggregated token and cost totals per org |
| `api.my_webhooks` | Webhook endpoints (no signing secret) |
| `api.available_models` | Active model configurations for frontend model picker (no invocation details) |

### 1.3 Triggers

| Trigger | Table | Events | Effect |
|---|---|---|---|
| `comparison_result_notify` | `comparison_results` | INSERT, UPDATE | `pg_notify` → Supabase Realtime Broadcast on channel `comparison_result:{comparison_id}`. Payload is minimal (id, status, model_id) — never includes output_text to stay under pg_notify 8 KB limit. |
| `organisations_updated_at` | `organisations` | UPDATE | Auto-sets `updated_at = now()` |
| `prompts_updated_at` | `prompts` | UPDATE | Auto-sets `updated_at = now()` |
| `model_configurations_updated_at` | `model_configurations` | UPDATE | Auto-sets `updated_at = now()` |

### 1.4 Key Unique Constraints

| Constraint | Table | Purpose |
|---|---|---|
| `comparison_results_unique_per_model` | `comparison_results(comparison_id, model_id)` | DB-level dedup — second INSERT on retry raises 23505, caught and ignored |
| `token_usage_comparison_model_unique` | `token_usage(comparison_id, model_id)` | ON CONFLICT DO NOTHING prevents double-accounting on QStash retries |
| `billing_hourly_ledger_unique_period` | `billing_hourly_ledger(organisation_id, period_start)` | Idempotent Stripe reporting upserts |
| `prompt_versions_unique_number` | `prompt_versions(prompt_id, version_number)` | Prevents duplicate version numbers per prompt |
| `api_keys_org_byok_provider_unique` (partial index) | `api_keys(organisation_id, byok_provider) WHERE byok_provider IS NOT NULL AND revoked_at IS NULL` | Active-only partial index. Revoked rows are excluded so the same provider can be removed and re-added without a uniqueness violation. |

---

## 2. Shared Utilities (`supabase/functions/_shared/`)

| File | Responsibility |
|---|---|
| `auth.ts` | `resolveAuthContext(req)` — validates JWT or API key, returns org_id + user_id + key_id + plan. Called as first operation in every edge function except the five exempted ones. |
| `cors.ts` | CORS preflight handler and response headers. |
| `plan-defaults.ts` | `PLAN_DEFAULTS` map: free, pro, team, enterprise — each with `modelsPerComparison`, `monthlyTokenLimit`, `invocationsPerMonth`, platform invocation caps. |
| `providers.ts` | Unified LLM invoker. Reads a `model_configurations` row, builds request body (three adapters: `anthropic_messages`, `openai_chat`, `google_generate`), resolves auth key, calls provider, extracts output text and token counts via JSONPath, returns `InvokeResult` (output, tokens, latency, cost). Also contains `resolveProviderKey` (looks up `byok_vault_secret_id` for the org+provider, retrieves plaintext from Supabase Vault via `byok_get_secret` RPC → falls back to platform env key), `loadModelConfigs` (Redis cache → DB fallback), and `idempotentIncr` (Lua script for atomic conditional INCR with done-marker TTL). |
| `qstash.ts` | `publish(url, body, options)` — publishes to Upstash QStash with dedup ID support. `verifyQStashSignature(req)` — checks `Authorization` header == `QSTASH_INTERNAL_SECRET` env var (value: `"lexio"`) for inbound callbacks. |
| `redis.ts` | Thin Upstash REST wrappers: get, set, incr, expire, del. Used for rate limit counters, model config cache, and idempotency markers. |
| `rate-limit.ts` | Redis sliding window rate limiter. |
| `evaluator.ts` | Eval criterion types, `CRITERION_SYSTEM_PROMPT` fallback constant, `buildCriterionPrompt`, `parseCriterionScore`. |
| `ollama.ts` | `invokeOllama` — calls a self-hosted Ollama instance via OpenAI-compatible `/v1/chat/completions`. Reads `OLLAMA_BASE_URL`, `OLLAMA_SECRET` (bearer token), `OLLAMA_CA_CERT` (PEM for self-signed TLS trust via `Deno.createHttpClient`), `OLLAMA_MODEL`. |
| `safety.ts` | PII/content safety utilities (stub). |

---

## 3. Edge Functions (31 total)

### 3.1 Auth-Exempt Functions (5)
These do not call `resolveAuthContext` — they use their own auth mechanism.

| Function | Auth mechanism | Purpose |
|---|---|---|
| `on-user-signup` | Supabase Auth webhook secret | Creates `private.users` and `private.organisations` rows on first signup. Sets `app_metadata.organisation_id` in the JWT. |
| `handle-stripe-webhook` | Stripe webhook signature | Processes `customer.subscription.updated/deleted` events — updates org plan and limits. |
| `run-comparison` | QStash HMAC signature | QStash callback — executes parallel LLM invocations with full idempotency guards. |
| `deliver-webhook` | QStash HMAC signature | Sends org webhook POST with HMAC-SHA256 signature header. Writes delivery log. |
| `check-quotas` | Service role (cron) | Hourly scan for orgs near or at hard cap — emits warnings, enforces blocks. |

### 3.2 User-Facing Functions (25)
All call `resolveAuthContext` as their first operation.

| Function | Method | Purpose |
|---|---|---|
| `health-check` | GET | Liveness probe. Returns 200. No auth required (JWT exemption). |
| `validate-request` | POST | Rate limit enforcement using Redis sliding window counters. Returns 429 with `Retry-After` on breach. |
| `submit-comparison` | POST | Creates comparison record (status: pending), enqueues to QStash, returns `{ runId, status: 'queued' }`. Enforces `modelsPerComparison` plan limit. |
| `run-tests` | POST | SDK entry point. ≤4 invocations → sync path (inline LLM calls, returns full results). >4 → async path (enqueues to QStash, returns `{ runId, status: 'queued' }`). Full entitlement check, `max_estimated_cost_usd` abort guard, same Stage 1/2 idempotency as `run-comparison`. |
| `sdk-get-result` | GET/POST | Returns `{ run_id, status, results[] }` for a given run ID. Scoped to calling org. Returns empty results array for queued/running status. |
| `sdk-fetch-prompt` | GET | Resolves prompt by version_id, slug+tag, slug+version, or slug (stable). Logs fetch to `sdk_fetch_log`. Returns rendered template text. |
| `score-outputs` | POST | LLM-as-a-Judge eval via Ollama (self-hosted `phi3.5` on Oracle VM) when `OLLAMA_ENABLED=true`, or OpenRouter as fallback. Parallel Aspect Evaluation (PAE) — one LLM call per criterion. Optional GPT-4o-mini consensus pass if divergence > 1 point. Writes `scores` jsonb + `composite_score = overall/5` to `comparison_results`. Fetches judge system prompt from prompt store (`evaluator-criterion-judge` slug) with fallback to hardcoded constant. Triggered via QStash from `run-comparison`. |
| `generate-suggestions` | POST | Generates prompt improvement suggestions (currently returning 500 — not fully implemented). |
| `record-feedback` | POST | Records user feedback on comparison results (currently returning 400). |
| `apply-suggestion` | POST | Applies a generated suggestion to create a new prompt version. |
| `sdk-list-prompts` | GET | Lists prompts for SDK `listPrompts()` method. |
| `sdk-list-comparisons` | GET | Lists comparisons for SDK (currently returning 500). |
| `cleanup-retention` | POST | Data retention enforcement — soft-deletes old records per plan. |
| `create-prompt` | POST | Creates a new prompt with slug validation. Returns prompt id. |
| `create-prompt-version` | POST | Creates a new version row for an existing prompt. Auto-increments version_number. |
| `promote-version` | POST | Sets `is_stable = true` on a version, clears stable flag on previous stable version for that prompt. |
| `generate-api-key` | POST | Creates SDK API key row, returns plaintext key exactly once (stored only as SHA-256 hash). |
| `manage-provider-key` | GET/POST/DELETE | Manages provider credentials (Anthropic, OpenAI, Google) independently of Lexio API keys. **Guards:** owner/admin role required for all methods; POST/DELETE additionally require Pro+ plan and `organisations.byok_enabled = true`. GET lists registered providers; POST stores the plaintext key in Supabase Vault via `byok_store_secret` and saves the returned vault UUID in `byok_vault_secret_id` (unique random `key_hash` per row to satisfy the global unique index); DELETE removes the vault secret then soft-revokes the row. Rows use `name = '__byok__{provider}'`, empty scopes, and are excluded from `api.my_api_keys`. |
| `manage-team` | POST | Invite, update role, or remove team members within the org. |
| `create-billing-portal` | POST | Creates a Stripe customer portal session URL for self-serve plan management. |
| `bust-rate-limit-cache` | POST | Invalidates Redis rate limit keys for an org (admin use). |
| `refresh-rate-limit-cache` | POST | Warms Redis with current rate limit config from DB. |
| `refresh-model-configs` | POST | Refreshes Redis `lx:{env}:models:active` cache from `model_configurations` table. 24-hour TTL. |
| `reconcile-billing` | POST | Weekly reconciliation: validates Postgres `billing_hourly_ledger` totals against Stripe invoice line items. Flags discrepancies. |

### 3.3 Invocation Pipeline Detail

**Sync path (run-tests, ≤4 pairs):**
1. `resolveAuthContext` → `validate-request` → entitlement check → prompt resolution
2. Per (prompt, model): `resolveProviderKey` → `invokeModel` → write `comparison_results` (UNIQUE guard) → write `token_usage` (ON CONFLICT DO NOTHING) → Redis Lua dedup INCR
3. Optional inline scoring via `score-outputs`
4. Return `TestRunResult`

**Async path (submit-comparison / run-tests >4 pairs):**
1. User-facing function: INSERT `comparisons` (status: pending) → publish to QStash with `comparison_id`
2. QStash → `run-comparison`: verify HMAC → load comparison → UPDATE status to running
3. Per model: Stage 1 guard (SELECT existing result → skip provider if found) → `resolveProviderKey` → `invokeModel` → INSERT `comparison_results` → `pg_notify` fires Realtime → frontend updates live
4. Per result: Stage 2 guard (check `accounting_done`) → INSERT `token_usage` ON CONFLICT → Redis Lua INCR with done-marker → set `accounting_done = true`
5. If evaluator: publish `score-outputs` to QStash
6. UPDATE `comparisons` status to complete
7. If webhook configured: publish `deliver-webhook` to QStash

### 3.4 BYOK Key Security

Provider keys are stored exclusively in Supabase Vault (pgsodium), which encrypts them at the database level using a root key managed by Supabase. The `api_keys` table stores only an opaque `byok_vault_secret_id` UUID. The plaintext key is retrieved from Vault at invocation time via the `byok_get_secret` SQL function (SECURITY DEFINER, service_role-only) and passed directly into the provider HTTP `Authorization` header. It is never assigned to a module-level variable, never included in a log statement, never written back to any table, and never returned in any response. Its scope ends at the completion of the provider HTTP call.

### 3.5 Per-Call BYOK (SDK Inline Keys)

`run-tests` accepts an optional `byok_keys: Record<string, string>` field in the request body. When present, the inline key for a provider takes precedence over both the DB-stored BYOK credential and the platform env key — resolved via `inlineKey ?? resolveProviderKey(...)`. Inline keys are used in-memory only, are never persisted, and are never forwarded to QStash. **This means inline BYOK only works on the sync path (≤4 total invocations).** For async runs, register credentials via `manage-provider-key` instead.

---

## 4. Idempotency Design

QStash retries any job that returns non-2xx. The pipeline is safe to retry at every stage:

| Stage | Mechanism |
|---|---|
| Provider call | Stage 1 guard: SELECT before invoke. If result row exists, skip call. UNIQUE(comparison_id, model_id) catches concurrent race at DB level (catch 23505). |
| Token accounting | Stage 2 guard: `accounting_done` boolean on `comparison_results`. Only writes `token_usage` and billing ledger if false. |
| token_usage double-insert | ON CONFLICT DO NOTHING on UNIQUE(comparison_id, model_id) |
| Redis INCR | Lua script checks `lx:{env}:accounted:{result_id}` done-marker (7-day TTL). If present, skips INCR. If absent, INCRs counter and sets marker atomically. 7 days exceeds any realistic retry window. |
| Billing ledger | INSERT ... ON CONFLICT (organisation_id, period_start) DO UPDATE — upsert safe. |

---

## 5. Provider Abstraction

All provider differences are expressed as data in `model_configurations`, not as code branches. Three request format adapters exist in `_shared/providers.ts`:

| Format | Used by |
|---|---|
| `anthropic_messages` | Anthropic Claude models |
| `openai_chat` | OpenAI models, DeepSeek (same wire format) |
| `google_generate` | Google Gemini models |

Adding a new model or provider requires only inserting a row into `model_configurations` with the correct `request_format`, `invocation_url`, auth header shape, response JSONPath extractors for output text and token counts, and per-token pricing. No code change needed.

---

## 6. CI/CD Pipelines

### `deploy-staging.yml` (triggers on push to `develop`)
1. Migration safety: `supabase start` → `db reset` → `db lint` on local stack
2. Edge function checks: `deno lint` + `deno check` + shared utility tests
3. Apply migrations to Supabase staging project
4. Deploy all edge functions to staging
5. Smoke tests: health-check, model_configurations count, validate-request, run-tests, sdk-get-result reachability

### `deploy-production.yml` (triggers on push to `main`)
1. Verify staging smoke tests passed for this SHA (gates on `deploy-staging.yml` conclusion)
2. Destructive migration scan (DROP TABLE/COLUMN/SCHEMA triggers manual approval gate via `prod-destructive` environment)
3. Apply migrations to production Supabase project
4. Deploy all edge functions to production
5. Smoke tests (same checks as staging)
6. Rollback job: if smoke tests fail after successful function deploy, re-deploys edge functions from previous git tag. Migrations are never rolled back (fix-forward only).

### `sdk-publish.yml` (triggers on push to `main` with `sdk/**` changes)
1. TypeScript SDK: version bump check vs npm registry → `npm ci` → `npm run build` → `npm publish --access public` (no provenance: source repo is private; NPM_TOKEN for first publish, then OIDC trusted publishing)
2. Python SDK: version bump check vs PyPI → `python -m build` → PyPI Trusted Publisher publish (keyless)
3. Creates GitHub Release with auto-generated changelog from git log

### `pr.yml` (triggers on PRs)
Runs linting, type checking, and unit tests across edge functions and SDK.

---

## 7. SDK

### TypeScript SDK (`sdk/typescript/`, package `@kenlexio/sdk` v1.0.0)
- **Runtime:** Node.js 18+, native `fetch`, NodeNext module resolution
- **Modules:** `errors.ts` (8 error classes), `types.ts` (all interfaces), `cache.ts` (prompt cache, key = slug:tag:version), `retry.ts` (exponential backoff [250, 500, 1000]ms, Retry-After header aware), `client.ts` (LexioClient — 9 public methods), `cli.ts` (6 commands), `index.ts` (public exports)
- **Methods:** `checkEntitlement`, `getPrompt`, `listPrompts`, `runTests`, `getResult`, `waitForResult` (polls with configurable interval/timeout), `createPrompt`, `createPromptVersion`, `promoteVersion`
- **CLI binary:** `lexio` — commands: `login`, `status`, `get-prompt`, `list-prompts`, `run-tests`, `get-result`. Credentials stored at `~/.lexio/credentials` (mode 0o600).
- **BYOK:** `LexioClientOptions.byokKeys` (`Record<string, string>`) sets default provider keys for all `runTests` calls. `RunTestsConfig.byokKeys` overrides per-call. Both are merged and sent as `byok_keys` in the request body (sync path only).

### Python SDK (`sdk/python/`, package `lexio-sdk` v1.0.0)
- **Runtime:** Python 3.11+, `httpx` for HTTP (sync + async), `click` for CLI
- **Modules:** `errors.py` (8 exception classes), `models.py` (dataclasses for all response types), `cache.py` (prompt cache with `time.monotonic()`), `retry.py` (`with_retry` sync + `async_with_retry`), `client.py` (`LexioClient` sync + `AsyncLexioClient` async, both context manager compatible), `cli.py` (Click CLI), `__init__.py` (public exports)
- **Parity:** Identical public API surface to TypeScript SDK. Both clients send `X-Lexio-SDK-Version` header.
- **BYOK:** `LexioClient(byok_keys={"openai": "sk-..."})` sets default provider keys. `RunTestsConfig.byok_keys` overrides per-call. Applies to both `LexioClient` and `AsyncLexioClient`.
- **README:** `sdk/python/README.md` added (required by hatchling build backend).
- **Dist:** `lexio_sdk-1.0.0.tar.gz` and `lexio_sdk-1.0.0-py3-none-any.whl` built locally. **Not yet published to PyPI** — requires PyPI Trusted Publisher config for `lexio-sdk` project before `sdk-publish.yml` can succeed.

### SDK Publish Prerequisites (not yet done)
- **npm (`@kenlexio/sdk`):** add `NPM_TOKEN` repository secret to GitHub; `sdk-publish.yml` uses it for the one-time first publish, then OIDC trusted publishing (no provenance: private repo).
- **PyPI (`lexio-sdk`):** configure Trusted Publisher in PyPI project settings (GitHub Actions, repo `lexio`, workflow `sdk-publish.yml`). No secret needed after that.

---

## 8. Current State

### What is complete (production-verified as of 2026-06-14)
- 28 migrations applied to production Supabase project
- All 14 `private` schema tables created
- All 10 `api` schema views created
- All 5 triggers registered
- 31 edge functions deployed from local codebase
- 12 shared utility modules
- TypeScript SDK and Python SDK implemented
- Eval pipeline end-to-end working: `submit-comparison → run-comparison → QStash → score-outputs → Ollama (Oracle VM) → DB`
- `composite_score` populated in production (`ollama:phi3.5`, confirmed 1.0000)
- Judge prompt seeded at slug `evaluator-criterion-judge`; fetched via `sdk-fetch-prompt` on each eval
- `model_configurations` seeded; model picker works
- Secrets configured: `OLLAMA_BASE_URL`, `OLLAMA_ENABLED`, `OLLAMA_CA_CERT`, `OLLAMA_SECRET`, `OLLAMA_MODEL`, `OPENROUTER_API_KEY`, `QSTASH_TOKEN`, `QSTASH_INTERNAL_SECRET`, `DEFAULT_EVAL_MODEL_ID`

### Ollama Infrastructure
- **Host:** Oracle VM at `79.72.81.249`, SSH via `ubuntu@79.72.81.249`
- **Model:** `phi3.5` served via Ollama
- **Proxy:** Nginx on port 443 with self-signed TLS cert (`CA:FALSE`, `extendedKeyUsage=serverAuth`)
- **Auth:** Bearer token in `Authorization` header (stored as `OLLAMA_SECRET` Supabase secret)
- **TLS trust:** Cert PEM stored as `OLLAMA_CA_CERT` Supabase secret; passed to `Deno.createHttpClient({ caCerts: [...] })`

### What is not yet built / known broken
See `docs/pending_changes.md` for the full issue list. Key items:
- `run-tests`, `sdk-list-comparisons`, `generate-suggestions` returning 500
- `record-feedback` returning 400
- SDK contract drift (listPrompts key, latest_version type, Python entitlement endpoint)
- No Dockerfile, docker-compose, or local QStash/Redis substitute
- PR #26 open: `feature/initial` → `main`

### Open constraints to keep in mind
- `private.comparisons.created_by_api_key_id` is now nullable (platform users invoking via session JWT have no API key)
- Full provider API responses are never logged — only success/fail flag and latency
- `invocation_url`, `auth_header_name`, `auth_header_prefix`, `extra_headers`, `extra_body_fields` columns in `model_configurations` are excluded from all `api` schema views
- BYOK decrypted key must never appear in logs, responses, or storage — constraint is by convention in `providers.ts`, not enforced by the DB
