# 6. Edge Functions Register
18 Edge Functions total. All deployed to api.lexio.dev/functions/v1/{name}.
Function
Trigger
Purpose
Function
Trigger
Purpose
on-user-signup
Supabase Auth Hook (custom_access_token) — NOT an async webhook
Creates organisation and users records synchronously inside the Supabase Auth transaction. The JWT is only issued after both rows are committed. No race condition exists — no frontend polling is required. See Section 2.4 of lexio-overall-design.md for full specification.
generate-api-key
POST - authenticated session
Generates key, hashes, optionally encrypts BYOK key, inserts record, returns raw key once.
validate-request
Internal shared utility
Rate limit enforcement for all plans. Called at start of every user-facing function. Returns 429 on limit exceeded.

> **Cache coherence note:** Supabase Edge Functions run across multiple V8 isolates. Each isolate maintains its own in-memory rate limit cache (the global Map in refresh-rate-limit-cache). This means cache entries can diverge across isolates, and short bursts of requests may transiently exceed the intended per-minute limit if isolates disagree. AUTHORITATIVE enforcement of sliding window counters is done via PostgreSQL unlogged tables (the INSERT ... ON CONFLICT DO UPDATE atomic increment pattern). The in-memory cache is used ONLY for plan limit thresholds (e.g., what the limit IS for this org), not for the rolling counter value itself. Per-minute counter state lives exclusively in Postgres. This eliminates divergence on the enforcement side.
> **Cache coherence note (Upstash Redis):** Supabase Edge Functions run across multiple V8 isolates. Each isolate previously maintained its own in-memory rate limit cache which could diverge. To provide a consistent, edge-friendly enforcement layer we use Upstash Redis for:

- authoritative sliding-window counters (INCR + EXPIRE per window key)
- shared plan-limit thresholds (JSON blob per org)
- model configuration cache (`lx:{env}:models:active`)
- invocation/month counters for platform metrics

Redis operations are atomic at the command level (single INCR returns the new count). `validate-request` performs an `INCR` on the per-window key and reads the cached thresholds from Redis. On first INCR the function sets a TTL (EXPIRE) for the window key. This removes hot Postgres write contention while keeping enforcement deterministic across isolates.

If Redis is unavailable, the system currently **fails open** (allows request through) while emitting an alert; monthly quota enforcement (idempotent, durable) continues to rely on Postgres `billing_hourly_ledger` and `token_usage` so billing is unaffected.

**Mitigation for cache miss thundering herd:** `refresh-rate-limit-cache` writes the org limits JSON into Redis with a jittered TTL (5m ± 30s). Isolates read from Redis instead of local memory to avoid simultaneous DB queries.
refresh-rate-limit-cache
Called by validate-request on cache miss
Reads effective plan limits (override or plan default) from Postgres and writes the JSON blob to Upstash Redis key `lx:{env}:limits:{org_id}` with a jittered TTL (5 min ± 30s). Edge Functions read thresholds from Redis on every request. Counter state is maintained via Redis INCR keys (`lx:{env}:rl:{org_id}:min:{window_min}`, etc.).
create-prompt
POST - write scope
Validates slug, checks uniqueness, inserts to private.prompts.
create-prompt-version
POST - write scope
Atomic version creation with FOR UPDATE lock to prevent duplicate version numbers.
promote-version
POST - admin/owner
Atomic promotion transaction: lock, update labels, update is_stable flag, invalidate cache, queue webhooks.
submit-comparison
POST - write scope
Validates models and variables, checks concurrent limit, creates comparison record, publishes to QStash. Records user_id and api_key_id.
run-tests
POST - write scope (x-api-key or session JWT)
SDK entry point for multi-model test execution. Accepts a list of prompt entries (by slug+tag, slug+version, or prompt_version_id) and a list of model IDs, then executes the full prompts × models matrix. **Sync path:** matrices of ≤ 4 total invocations are executed inline and results returned in the same HTTP response. **Async path:** matrices > 4 pairs, or when `async: true` is passed, creates a comparison record and enqueues to QStash via `run-comparison`; returns `{ run_id, status: "queued" }`. Enforces plan-level `modelsPerComparison` limit before any invocation. Performs entitlement + quota check (hard-cap enforcement via Redis snapshot). Supports `max_estimated_cost_usd` abort threshold to prevent runaway spend. On sync completion, fires `score-outputs` via QStash for each result if `evaluator: true`. Both paths write to `comparison_results` and `token_usage` with full idempotency guards (Stage 1: result existence check; Stage 2: `accounting_done` flag + `ON CONFLICT DO NOTHING` on `token_usage`).
sdk-get-result
GET or POST - read scope (x-api-key or session JWT)
Retrieves the current state of a `run_id` (comparison ID) created by `run-tests` or `submit-comparison`. If the job is still `pending` or `running`, returns the status with an empty results array so the SDK can poll. On `complete` or `failed`, returns the full shaped result array: per-model output text, token counts (input/output/total), estimated cost, latency, evaluator score (composite + component scores), and invocation source (platform/byok). The response is org-scoped — a caller cannot retrieve a run_id belonging to a different organisation. Used by SDK methods `getResult()` and `waitForResult()`.
run-comparison
QStash callback only
Loads `lx:{env}:models:active` from Redis (falls back to `model_configurations` DB if missing), resolves API keys (BYOK-or-platform via `_shared/providers.ts`), runs LLM calls via `invocation_url`, writes results, triggers scoring, updates status. Fully idempotent across QStash retries via two checkpointed stages: **Stage 1** — queries `comparison_results` for `(comparison_id, model_id)` before invoking the provider; skips the provider call if a result row already exists. The UNIQUE constraint on `(comparison_id, model_id)` ensures concurrent retries resolve to one winner via a 23505 conflict catch. **Stage 2** — checks `accounting_done` on the result row before writing to `token_usage` (with `ON CONFLICT DO NOTHING`) and incrementing Redis via an idempotent Lua script with a 7-day done-marker key (`lx:{env}:accounted:{result_id}`). Sets `accounting_done = true` after both writes. Records `invocation_source` as `platform` or `byok` on each result row. BYOK key is decrypted in-memory, passed directly to the HTTP call, and never stored, logged, or included in any response. Monthly invocation counter incremented only once per result via the Lua done-marker guard.
score-outputs
Internal - called by run-comparison
Calls Claude Haiku for each output/criterion pair. Returns scored results.
sdk-fetch-prompt
GET - read scope, Edge Function auth
Returns prompt version. Sets Cache-Control headers. Inserts a row into `private.sdk_fetch_log` for audit/attribution (prompt delivery only — model is not called here, no tokens consumed). Actual model token counts are recorded in `private.token_usage` separately by run-comparison.

check-quotas
QStash Schedule - every hour
Idempotent hourly billing aggregator. For each org on a paid plan: (1) Checks billing_hourly_ledger for the current UTC hour window. (2) If row already exists with stripe_reported_at IS NOT NULL: skip (already processed). (3) Otherwise: inserts or updates ledger row with token totals from `private.token_usage` (no event_type filter needed — all rows in token_usage are billable comparison events). (4) If overage_tokens > 0: calls stripe.subscriptionItems.createUsageRecord({ action: 'increment', idempotencyKey: '{org_id}:{period_start_unix}' }) and stamps stripe_reported_at on success. If Stripe call fails, ledger row remains with stripe_reported_at NULL and the next hourly run retries safely.
refresh-model-configs
QStash Schedule - daily 03:00 UTC
Reads model-configurations.json from Supabase Storage. Performs strict validation before upserting: test-invokes each model config against a hardcoded 5-token fixture prompt ("Say: OK"). SECURITY RULES: (1) Provider credentials are loaded ONLY from Supabase Edge Function secrets (ANTHROPIC_API_KEY, OPENAI_API_KEY, GOOGLE_API_KEY) — never from the JSON config file itself. (2) Full provider API responses are NEVER logged — only success/fail + latency. (3) The fixture prompt uses the same hosted provider keys as run-comparison (no separate test account needed — cost is ≈5 tokens per model per day, negligible). (4) Any model that fails fixture validation is marked is_active=false and NOT upserted. Alerts Logflare with model_id and failure reason.
After successful validation the function writes a normalized JSON array to Upstash Redis key `lx:{env}:models:active` with TTL 24h so Edge Functions can read model configs without hitting the DB on hot paths.
deliver-webhook
QStash callback with retry
Validates QStash signature, constructs HMAC-signed payload, POSTs to customer URL, records delivery attempt.
handle-stripe-webhook
Stripe webhook
Validates Stripe signature, processes subscription events, updates org plan and limits, and publishes a `bust-rate-limit-cache` message to QStash for the affected organisation to invalidate Redis plan-threshold keys immediately after plan changes.
manage-team
POST - admin/owner
Invite member (Supabase Auth invite email), update role (protect last owner), remove member (soft delete + revoke keys).
create-billing-portal
POST - authenticated
Creates Stripe Customer Portal session URL. Redirects user to Stripe for all billing management.
bust-rate-limit-cache
QStash callback
Deletes `lx:{env}:limits:{org_id}` from Upstash Redis to force immediate reload of plan thresholds by Edge Function isolates. Invoked by `handle-stripe-webhook` on subscription.updated and by admin tooling when overrides change.
reconcile-billing
QStash Schedule - weekly Sunday 02:00 UTC
Compares SUM(overage_tokens) from billing_hourly_ledger (WHERE stripe_reported_at IS NOT NULL) against Stripe invoice line items via stripe.invoiceItems.list(). Flags rows where delta > 5% by setting reconciliation_flag=true. Never auto-corrects Stripe — surfaces mismatches to on-call via Logflare alert.

prompt-regression
POST - write scope (x-api-key)
Synchronous, stateless regression check for CI/CD pipelines. Accepts a prompt slug, candidate identifier (label or version number), a list of test cases (max 20), optional eval criteria, an inference model, and a score threshold. Resolves both the stable (baseline) and candidate `prompt_versions` rows for the given org. For each test case, invokes the inference model against both versions in parallel, then scores both outputs using the LLM judge (same `_shared/evaluator.ts` logic as `score-outputs`). Returns a normalised 0–1 overall score for baseline and candidate, the per-case delta breakdown, and a `passed` boolean (`delta >= threshold`). **No DB writes. No QStash. No migrations required.** Enforces standard API-key auth and rate limiting. Maximum 20 test cases per call to bound latency. Used by `LexioRegressionClient.checkRegression()`, `.checkPRCommit()`, and `.checkPipelineTollgate()` in the TypeScript and Python SDKs.

rotate-byok-master-key
POST - admin only (internal tooling, not customer-facing)
Re-encrypts all BYOK keys when the master encryption key is rotated. Required before any customer keys exist in production.

Steps:
1. Load new master key from secret `BYOK_MASTER_ENCRYPTION_KEY_V{N+1}` and current version N from `BYOK_MASTER_KEY_VERSION` env var.
2. Query all `private.api_keys` WHERE `byok_encrypted_key IS NOT NULL AND byok_key_version = N`.
3. For each row: decrypt `byok_encrypted_key` using version-N master key (AES-256-GCM). Re-encrypt plaintext with version-(N+1) master key. Update `byok_encrypted_key` and `byok_key_version = N+1` in the same row.
4. Process in batches of 50. Each batch runs in a DB transaction — partial batch failure rolls back that batch only; previously committed batches are not re-processed because `byok_key_version` is checked before decryption.
5. On completion: log count of rotated keys to Logflare. Do NOT log plaintext keys or decrypted values at any point.
6. After full rotation: decommission old master key secret from Supabase Edge Function secrets.

SECURITY: Provider credentials are never logged. The function validates QStash signature (same as other internal callbacks) to prevent unauthorized invocation.

