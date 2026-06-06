# 3. Database Tables
12 tables in the private schema. All use UUID primary keys, timestamptz columns in UTC, and soft deletes via deleted_at. Alembic manages migrations applied via Supabase CLI.
## 3.1 organisations

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| name | varchar(255) NOT NULL |  |  |
| slug | varchar(100) UNIQUE NOT NULL |  | CHECK: ^[a-z0-9-]+$ |
| plan | varchar(50) NOT NULL | 'free' | free | pro | team | enterprise |
| stripe_customer_id | varchar(100) | NULL |  |
| stripe_subscription_id | varchar(100) | NULL |  |
| monthly_token_limit | bigint NOT NULL | 500000 | See rate limiting section for per-plan values |
| token_overage_hard_cap | boolean NOT NULL | false | Block vs warn on quota hit |
| created_at | timestamptz NOT NULL | now() |  |
| updated_at | timestamptz NOT NULL | now() | Auto-updated by trigger |
| deleted_at | timestamptz | NULL | Soft delete |
## 3.2 users

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| organisation_id | uuid NOT NULL FK |  | -> organisations(id) |
| supabase_auth_id | uuid UNIQUE NOT NULL |  | Links to auth.users |
| email | varchar(320) UNIQUE NOT NULL |  | RFC5321 max |
| display_name | varchar(255) | NULL |  |
| role | varchar(50) NOT NULL | 'member' | owner | admin | member | viewer |
| created_at | timestamptz NOT NULL | now() |  |
| last_login_at | timestamptz | NULL | Updated by on-login Edge Function |
| deleted_at | timestamptz | NULL |  |
## 3.3 api_keys

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| organisation_id | uuid NOT NULL FK |  |  |
| created_by | uuid NOT NULL FK |  | -> users(id) |
| name | varchar(255) NOT NULL |  |  |
| key_prefix | varchar(12) NOT NULL |  | lx_live_xxxx - display only |
| key_hash | varchar(64) UNIQUE NOT NULL |  | SHA-256 hex. Never return to client. |
| scopes | text[] NOT NULL | ARRAY['read'] | read | write | admin |
| byok_provider | varchar(50) | NULL | anthropic | openai | google |
| byok_encrypted_key | text | NULL | AES-256-GCM: base64(iv+ct+tag) |
| byok_key_version | integer | 1 | Identifies the master key version used for rotation |
| last_used_at | timestamptz | NULL |  |
| expires_at | timestamptz | NULL |  |
| revoked_at | timestamptz | NULL |  |
| created_at | timestamptz NOT NULL | now() |  |
## 3.4 rate_limit_overrides
Stores per-organisation overrides to the default plan rate limits. Created by admin tooling only. Allows granting higher limits to specific orgs on the same plan (e.g. a power-user free tier org or an enterprise trial).

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| organisation_id | uuid UNIQUE NOT NULL FK |  | -> organisations(id). One override set per org. |
| api_requests_per_minute | integer | NULL | NULL = use plan default |
| api_requests_per_day | integer | NULL | NULL = use plan default |
| comparisons_per_day | integer | NULL | NULL = use plan default |
| concurrent_comparisons | integer | NULL | NULL = use plan default |
| monthly_token_limit | bigint | NULL | NULL = use organisations.monthly_token_limit |
| reason | text | NULL | Admin note explaining the override |
| expires_at | timestamptz | NULL | NULL = permanent override |
| created_at | timestamptz NOT NULL | now() |  |
| created_by_admin | varchar(255) NOT NULL |  | Email of admin who set the override |
## 3.5 prompts

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| organisation_id | uuid NOT NULL FK |  |  |
| created_by | uuid NOT NULL FK |  |  |
| slug | varchar(200) NOT NULL |  | CHECK: ^[a-z0-9][a-z0-9-]{0,198}$ |
| name | varchar(255) NOT NULL |  |  |
| description | text | NULL |  |
| tags | text[] | NULL | GIN indexed |
| is_public | boolean NOT NULL | false |  |
| created_at | timestamptz NOT NULL | now() |  |
| updated_at | timestamptz NOT NULL | now() |  |
| deleted_at | timestamptz | NULL |  |
| UNIQUE INDEX | (organisation_id, slug) WHERE deleted_at IS NULL (replaces UNIQUE constraint to support soft deletes) |  |  |
## 3.6 prompt_versions

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| prompt_id | uuid NOT NULL FK |  |  |
| created_by | uuid NOT NULL FK |  |  |
| version_number | integer NOT NULL |  | SELECT MAX+1 FOR UPDATE prevents race |
| label | varchar(50) NOT NULL | 'draft' | draft | stable | archived |
| is_stable | boolean NOT NULL | false | Enforced unique per prompt_id via partial unique index |
| system_prompt | text | NULL | Sent as system role to providers |
| user_prompt_template | text NOT NULL |  | {{variable}} interpolation. Immutable after insert. |
| variables | jsonb NOT NULL | '{}' | {name:{type,required,default,description}} |
| model_hint | varchar(100) | NULL |  |
| max_tokens | integer CHECK(> 0) | NULL |  |
| temperature | numeric(3,2) CHECK(0-2) | NULL |  |
| top_p | numeric(3,2) CHECK(0-1) | NULL |  |
| metadata | jsonb NOT NULL | '{}' |  |
| change_note | text | NULL |  |
| created_at | timestamptz NOT NULL | now() | Immutable. Version content never updated. |
| UNIQUE | (prompt_id, version_number) |  |  |
## 3.7 model_configurations
Replaces pricing_config. Stores everything needed to invoke a provider including URL, auth headers, request/response format, and pricing. Refreshed daily by a scheduled Edge Function. Adding a new provider requires only inserting a new row - no code changes.

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| model_id | varchar(100) UNIQUE NOT NULL |  | anthropic/claude-sonnet-4, openai/gpt-4o, etc. |
| provider | varchar(50) NOT NULL |  | anthropic | openai | google |
| display_name | varchar(255) NOT NULL |  | Shown in model selector UI |
| invocation_url | varchar(500) NOT NULL |  | Full HTTPS endpoint. NEVER exposed to browser. |
| auth_header_name | varchar(100) NOT NULL |  | x-api-key (Anthropic), Authorization (OpenAI/Google) |
| auth_header_prefix | varchar(50) | NULL | NULL for Anthropic. Bearer for OpenAI/Google. |
| request_format | varchar(50) NOT NULL |  | anthropic_messages | openai_chat | google_generate |
| response_output_path | varchar(200) NOT NULL |  | JSONPath: choices.0.message.content |
| response_input_tokens_path | varchar(200) NOT NULL |  | JSONPath: usage.prompt_tokens |
| response_output_tokens_path | varchar(200) NOT NULL |  | JSONPath: usage.completion_tokens |
| input_cost_per_1k | numeric(10,8) NOT NULL |  | USD |
| output_cost_per_1k | numeric(10,8) NOT NULL |  | USD |
| context_window | integer NOT NULL |  | Max tokens in + out |
| max_output_tokens | integer NOT NULL |  | Provider maximum |
| supports_system_prompt | boolean NOT NULL | true |  |
| supports_streaming | boolean NOT NULL | true | Reserved for future use |
| extra_headers | jsonb | NULL | e.g. {"anthropic-version":"2023-06-01"} |
| extra_body_fields | jsonb | NULL | Provider-specific required body fields |
| is_active | boolean NOT NULL | true |  |
| last_refreshed_at | timestamptz NOT NULL | now() | Set by daily refresh job |
| created_at | timestamptz NOT NULL | now() |  |
| updated_at | timestamptz NOT NULL | now() |  |
| SECURITY: invocation_url, auth_header_name, auth_header_prefix, extra_headers, and extra_body_fields must never appear in any api schema view. These are internal routing fields accessible only by Edge Functions using the service role key. |

## 3.8 comparisons

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| organisation_id | uuid NOT NULL FK |  |  |
| created_by_user_id | uuid FK | NULL | Populated when JWT present. NULL for programmatic. |
| created_by_api_key_id | uuid NOT NULL FK |  | Always populated - every request needs a key. |
| prompt_version_id | uuid FK | NULL | NULL for ad-hoc |
| raw_prompt_text | text | NULL | Stored when no version_id |
| variable_values | jsonb NOT NULL | '{}' | Makes comparison reproducible |
| model_ids | text[] NOT NULL |  | Array of model_configurations.model_id |
| eval_criteria | jsonb NOT NULL | '[]' | [{name, weight, description}] |
| status | varchar(50) NOT NULL | 'pending' | pending \| running \| complete \| failed |
| created_at | timestamptz NOT NULL | now() |  |
| completed_at | timestamptz | NULL |  |

## 3.9 comparison_results
Note: A PostgreSQL Database Trigger is attached to this table to `pg_notify` the `lexio_realtime` broadcast channel on INSERT/UPDATE. This allows the frontend to receive realtime updates without exposing the private schema.

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| comparison_id | uuid NOT NULL FK |  |  |
| model_id | varchar(100) NOT NULL |  | Preserved even if model deactivated |
| invocation_source | varchar(50) NOT NULL |  | platform \| byok — determines which API key was used for the LLM call |
| output_text | text NOT NULL | '' | Empty string not NULL on error |
| input_tokens | integer NOT NULL |  |  |
| output_tokens | integer NOT NULL |  |  |
| latency_ms | integer NOT NULL |  |  |
| cost_usd | numeric(12,8) NOT NULL |  | Calculated at invocation time |
| scores | jsonb NOT NULL | '{}' | {criterion:{score,reasoning}} |
| composite_score | numeric(5,4) | NULL | NULL until scoring complete |
| error_message | text | NULL |  |
| created_at | timestamptz NOT NULL | now() |  |

## 3.10 token_usage

**Billing source of truth.** Written exclusively by `run-comparison` after receiving a real LLM response. Every row represents actual model invocation — no zero-token rows, no nullable billing columns. `check-quotas` aggregates this table without any `event_type` filter because all rows here are billable comparison events.

> **Retry rule:** If `run-comparison` retries a failed comparison, it MUST DELETE the previous `comparison_results` row for that `(comparison_id, model_id)` pair before inserting a new one. The UNIQUE constraint on `(comparison_id, model_id)` in `comparison_results` enforces this.

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| organisation_id | uuid NOT NULL FK |  |  |
| api_key_id | uuid NOT NULL FK |  | Always populated. Which key was used. |
| user_id | uuid FK | NULL | Populated when JWT present. NULL for programmatic requests. |
| prompt_version_id | uuid FK | NULL |  |
| comparison_id | uuid NOT NULL FK |  | Always populated — this table is comparison events only. |
| model_id | varchar(100) NOT NULL |  | Always present — model was invoked. |
| input_tokens | integer NOT NULL |  |  |
| output_tokens | integer NOT NULL |  |  |
| cost_usd | numeric(12,8) NOT NULL |  |  |
| recorded_at | timestamptz NOT NULL | now() |  |

## 3.10b sdk_fetch_log

**Audit and attribution only. Never used for billing.** Written by `sdk-fetch-prompt` to record prompt delivery events. Separated from `token_usage` to eliminate the risk of accidental billing aggregation of zero-cost fetch events.

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| organisation_id | uuid NOT NULL FK |  |  |
| api_key_id | uuid NOT NULL FK |  |  |
| user_id | uuid FK | NULL |  |
| prompt_version_id | uuid FK | NULL |  |
| recorded_at | timestamptz NOT NULL | now() |  |

## 3.10a billing_hourly_ledger

This table is the **idempotency and reconciliation layer** between Postgres usage data and Stripe metered billing. `check-quotas` writes one row per org per UTC hour. It never reads raw `token_usage` rows more than once for the same period.

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| organisation_id | uuid NOT NULL FK |  |  |
| period_start | timestamptz NOT NULL |  | Start of the UTC hour (e.g. 2026-06-06T14:00:00Z) |
| period_end | timestamptz NOT NULL |  | Exactly period_start + 1 hour |
| comparison_tokens | bigint NOT NULL | 0 | Sum of tokens from event_type='comparison' in this window |
| overage_tokens | bigint NOT NULL | 0 | MAX(0, comparison_tokens - remaining_monthly_allowance) |
| stripe_idempotency_key | varchar(128) NOT NULL |  | `{org_id}:{period_start_unix}` — passed to Stripe createUsageRecord |
| stripe_reported_at | timestamptz | NULL | NULL until Stripe call succeeds |
| stripe_usage_record_id | varchar(100) | NULL | Returned by Stripe on success |
| reconciliation_flag | boolean NOT NULL | false | Set true if a reconciliation job detects a mismatch |
| created_at | timestamptz NOT NULL | now() |  |
| UNIQUE | (organisation_id, period_start) |  | Prevents duplicate rows for the same hour |

> **Reconciliation job (`reconcile-billing`):** A weekly scheduled function compares `SUM(overage_tokens)` from `billing_hourly_ledger` against the Stripe invoice line items via `stripe.invoiceItems.list()`. If the delta exceeds 5%, it sets `reconciliation_flag = true` and pages on-call via a Logflare alert. This function never corrects Stripe automatically — mismatches are reviewed manually.

## 3.11 webhooks

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| organisation_id | uuid NOT NULL FK |  |  |
| url | varchar(2048) NOT NULL |  | HTTPS only. RFC1918 IPs rejected. |
| events | text[] NOT NULL |  | prompt.stable.updated \| comparison.complete \| quota.warning |
| signing_secret | varchar(64) NOT NULL |  | HMAC-SHA256. Shown once. Never in api views. |
| is_active | boolean NOT NULL | true |  |
| last_triggered_at | timestamptz | NULL |  |
| created_at | timestamptz NOT NULL | now() |  |

## 3.12 webhook_deliveries

| Column | Type | Default | Notes |
|---|---|---|---|
| id | uuid PK | gen_random_uuid() |  |
| webhook_id | uuid NOT NULL FK |  |  |
| event_type | varchar(100) NOT NULL |  |  |
| payload | jsonb NOT NULL |  |  |
| response_status | integer | NULL | NULL on network error |
| latency_ms | integer | NULL |  |
| attempt_number | integer NOT NULL | 1 | Max 5 |
| delivered_at | timestamptz | NULL | NULL until 2xx |
| failed_at | timestamptz | NULL |  |
| error_message | text | NULL |  |
| created_at | timestamptz NOT NULL | now() |  |

## 3.13 Indexes

| Table | Index | Purpose |
|---|---|---|
| organisations | ON (slug) WHERE deleted_at IS NULL | Org lookup by slug |
| prompts | ON (organisation_id, slug) WHERE deleted_at IS NULL (UNIQUE) | Primary SDK + API lookup |
| prompts | USING GIN (tags) | Tag containment filter |
| prompts | USING GIN (to_tsvector('english', name \|\| ' ' \|\| COALESCE(description,''))) | Full-text search |
| prompt_versions | ON (prompt_id, label) | Fetch by label |
| prompt_versions | ON (prompt_id) WHERE is_stable = true (UNIQUE) | Enforces single stable version per prompt |
| prompt_versions | ON (prompt_id, version_number DESC) | Latest N versions |
| api_keys | ON (key_hash) | Auth lookup - hit on every request |
| api_keys | ON (organisation_id) WHERE revoked_at IS NULL | List active keys |
| model_configurations | ON (provider, is_active) | UI model selector filter |
| rate_limit_overrides | ON (organisation_id) | Per-org override lookup on every request |
| comparisons | ON (organisation_id, status, created_at DESC) | List with status filter |
| comparison_results | ON (comparison_id, composite_score DESC NULLS LAST) | Results sorted by score |
| token_usage | ON (organisation_id, recorded_at DESC) | Billing aggregation |
| token_usage | ON (user_id, recorded_at DESC) WHERE user_id IS NOT NULL | Per-user breakdown |
| webhook_deliveries | ON (webhook_id, created_at DESC) | Delivery history |

## 3.14 api Schema Views

| View | Columns exposed |
|---|---|
| api.my_prompts | id, slug, name, description, tags, is_public, created_at, updated_at. Excludes: created_by, deleted_at. Filter: deleted_at IS NULL. |
| api.my_prompt_versions | All columns except created_by. Archived versions excluded unless ?label=archived requested. |
| api.my_comparisons | id, status, model_ids, eval_criteria, created_at, completed_at. Excludes: raw_prompt_text. |
| api.my_comparison_results | All result columns. Joined to comparisons to enforce org scope. |
| api.my_api_keys | id, name, key_prefix, scopes, byok_provider, last_used_at, expires_at, revoked_at, created_at. NEVER key_hash or byok_encrypted_key. |
| api.available_models | model_id, provider, display_name, input_cost_per_1k, output_cost_per_1k, context_window, supports_system_prompt. NEVER invocation_url, auth headers, extra_headers, extra_body_fields. |
| api.my_usage_summary | Aggregated daily token usage and cost per org. No raw token_usage rows. |
| api.my_webhooks | id, url, events, is_active, last_triggered_at, created_at. NEVER signing_secret. |
 4. Rate Limiting | 4.1 Design Philosophy |
| Rate limiting in Lexio mirrors Supabase's approach: generous free tier to encourage adoption, paid tiers that remove friction rather than simply increasing numbers, and clear upgrade prompts when limits are approached. Rate limits are enforced at two layers: fast Redis-based sliding-window counters and shared caches (Upstash Redis) for per-request enforcement, and durable Postgres aggregations (billing_hourly_ledger / token_usage) for monthly billing and reconciliation. | 4.2 Plan Definitions | Limit | Free |
| Pro ($25/mo) | Team ($599/mo) | Enterprise | Limit |
| Free | Pro ($25/mo) | Team ($599/mo) | Enterprise |
| API requests / minute | 30 | 120 | 300 |
| Custom | API requests / day | 500 | 10,000 |
| 50,000 | Custom | Comparisons / day | 5 |
| 50 | 200 | Unlimited | Concurrent comparisons |
| 1 | 3 | 10 | Custom |
| Models per comparison | 2 | 5 | All |
| All | Monthly token limit | 500K | 10M |
| 100M | Custom | Prompts per org | 10 |
| 500 | Unlimited | Unlimited | Prompt versions per prompt |
| 5 | 50 | Unlimited | Unlimited |
| API keys per org | 2 | 10 | Unlimited |
| Unlimited | Team members | 1 (solo) | 3 |
| 25 | Unlimited | Webhooks | 0 |
| 3 | 20 | Unlimited | SDK fetches / minute |
| 60 | 500 | 2000 | Custom |
| Export (CSV/JSON) | No | Yes | Yes |
| Yes | BYOK (own API keys) | Yes | Yes |
| Yes | Yes | Eval criteria scoring | No |
| Yes | Yes | Yes | Comparison history |
| 7 days | 30 days | 1 year | Custom |
| NOTE: Pricing mirrors Supabase model: Free is genuinely useful for solo developers. Pro removes the per-feature friction. Team is priced per-organisation not per-seat above the included 25 members. Enterprise is negotiated. | 4.3 Rate Limit Enforcement - Edge Function Logic | Every user-facing Edge Function begins by calling a shared validate-request utility before executing any business logic. This utility enforces per-request limits using Upstash Redis (atomic INCR + EXPIRE) and reads cached thresholds from Redis; Postgres aggregates remain authoritative for monthly billing. | Step 1 - Load effective limits |
| •	Check Edge Function in-memory global cache for rate_limits:{org_id} (TTL 5 minutes) | •	On cache miss: query private.rate_limit_overrides WHERE organisation_id = org_id | •	If override exists and not expired: use override values where non-null, fall back to plan defaults for null columns | •	If no override: use plan defaults from the PLAN_DEFAULTS constant loaded at Edge Function startup |
| •	Cache resolved limits back to Redis with jittered TTL (5 minutes ± 30s) | Step 2 - Check per-minute API request limit | •	Use Redis atomic counter `INCR lx:{env}:rl:{org_id}:min:{window_min}`. On first INCR the function sets `EXPIRE` to 90s. The returned counter is authoritative and shared across isolates. | •	If counter > api_requests_per_minute: return 429 with Retry-After header (seconds to next minute boundary) |
| •	If count > api_requests_per_minute: return 429 with Retry-After header (seconds to next minute boundary) | Step 3 - Check per-day API request limit | •	Same unlogged table pattern, using day boundary as window_timestamp. | •	If count > api_requests_per_day: return 429 with message "Daily request limit reached. Resets at midnight UTC." |
| Step 4 - Check comparison-specific limits (comparison endpoints only) | •	Concurrent comparisons: tracked via Redis INCR/DECR on `lx:{env}:rl:{org_id}:concurrent` with a short TTL. Creation uses a small transactional pattern (Lua script or WATCH/MULTI) to ensure atomicity and avoid races. If value > concurrent_comparisons limit: return 429 "Too many concurrent comparisons". | •	Daily comparisons: use Redis `INCR lx:{env}:rl:{org_id}:day:{window_day}` as above. | •	Models per comparison: validate length of model_ids array against plan limit before creating comparison record |
| Step 5 - Check token quota | •	Monthly token quota is authoritative in Postgres via `billing_hourly_ledger` and `token_usage`. `check-quotas` aggregates and writes a remaining-quota snapshot into Redis (`lx:{env}:quota:{org_id}`) hourly; `validate-request` reads this cached snapshot for fast hard-cap checks. If Redis is stale or unavailable, the function falls back to a conservative allow/deny policy configurable per environment. | •	If value > monthly_token_limit AND token_overage_hard_cap = true: return 402 "Monthly token quota exceeded. Upgrade plan or wait for reset." | •	If value > monthly_token_limit * 0.8: return a warning header. Used to show warning banner in dashboard. |
## 4.4 Rate Limit Response Format
All rate limit responses return HTTP 429 with RFC 7807 Problem Details body and standard rate limit headers.
Header
Value
X-RateLimit-Limit
The limit that was exceeded (per-minute, per-day, etc.)
X-RateLimit-Remaining
Requests remaining in current window (0 when limit hit)
X-RateLimit-Reset
Unix timestamp when the window resets
Retry-After
Seconds until the client may retry
X-RateLimit-Policy
Human-readable description: "30 requests per minute on Free plan"
## 4.5 SDK Rate Limiting
SDK fetches use a separate limit (sdk_fetches_per_minute) because they are production traffic - a rate limited SDK fetch breaks a customer's application. SDK limits are more generous than API limits and tracked separately so a runaway comparison job cannot exhaust the quota that protects production SDK traffic.
SDK rate limit track uses Redis counters per API key (`INCR lx:{env}:rl:api_key:{api_key_id}:min:{window_min}`) so SDK traffic is rate-limited independently of org counters. Per API key limits prevent one misbehaving key from blocking all SDK traffic for the org. On SDK rate limit hit: the sdk-fetch-prompt Edge Function returns 429 with Retry-After. The SDK client implements exponential backoff with jitter (250ms, 500ms, 1000ms + jitter), then throws `RateLimitError`.
## 4.6 Rate Limit Headers on All Responses
Even non-rate-limited responses include rate limit headers so clients can proactively manage their usage. The validate-request utility appends headers to every response regardless of whether a limit was hit. This matches Supabase's behaviour and enables clients to build quota dashboards without additional API calls.
## 4.7 Upgrade Prompts
When an org reaches 80% of any daily or monthly limit, the validate-request utility attaches a warning header to the response. The dashboard reads this flag (cached in the frontend session) and shows a dismissable yellow banner: "You have used 82% of your daily comparison limit. Upgrade to Pro for 10x more." The banner links directly to /app/settings/billing. When the limit is actually hit, the response body's detail field contains a specific message with a link to upgrade.

