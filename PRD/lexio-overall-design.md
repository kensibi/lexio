# LEXIO Supabase Design Document


Tables + Edge Functions + Rate Limiting + Billing + CI/CD | Version 2.0 - June 2026

Database
Supabase PostgreSQL 16 - private schema - 12 tables + 1 override table
Edge Functions
16 total (15 application + 1 shared validate-request utility)
Rate limiting
PostgreSQL unlogged tables (sliding window via pg_cron) - 4 tiers - per-org overrides supported
Upstash Redis (optional) - fast edge-friendly counters and shared caches. Redis is used for per-minute/day sliding counters, plan-threshold caching, model-config cache, and platform invocation counters. Durable financial ledgers and authoritative token usage remain in Postgres.
## Redis Architecture (Upstash)

All Redis keys are namespaced by environment to prevent staging/production collisions. Upstash is chosen for its HTTP-based Edge compatibility.

Key patterns (examples):

- `lx:{env}:rl:{org_id}:min:{window_min}` — per-org per-minute counter (INCR + EXPIRE 90s)
- `lx:{env}:rl:{org_id}:day:{window_day}` — per-org per-day counter (INCR + EXPIRE 25h)
- `lx:{env}:rl:{org_id}:concurrent` — concurrent comparison counter (INCR/DECR with short TTL; use Lua script for atomic check-and-increment)
- `lx:{env}:limits:{org_id}` — JSON blob of resolved plan thresholds (TTL 5m ± 30s)
- `lx:{env}:models:active` — JSON array of validated model configurations (TTL 24h)
- `lx:{env}:invocations:{org_id}:{year_month}` — monthly invocation counter (INCR, TTL 33 days)
- `lx:{env}:quota:{org_id}` — hourly snapshot of remaining monthly quota written by `check-quotas`

Pattern notes:
- Counters use `INCR` and `EXPIRE` to avoid hot Postgres writes under high concurrency. On first `INCR` the function sets the TTL. Redis operations are atomic per command, which provides deterministic enforcement across Edge isolates.
- Critical financial data (billing hourly ledger, token_usage authoritative rows) remain in Postgres; Redis is a fast enforcement/cache layer, not the financial source of truth.
- Failure mode: the system is configured to **fail open** for per-request enforcement (emit alerts and fall back to conservative behavior) so a short Redis outage does not take down the product; reconciliation and billing continue via Postgres.
Billing
Stripe - Supabase-style pricing - Free / Pro $25 / Team $599 / Enterprise
CI/CD
GitHub Actions + Supabase CLI + Vercel CLI - migration-first deploy ordering




# 1. Project Identity
## 1.1 Project Name
Chosen name: Lexio. Derived from the Latin lexicon. Short, memorable, technically credible, no obvious trademark conflicts. Works well as a brand and as a developer-facing product name.
Hostname
Use
Primary domain
lexio.dev
Dashboard
app.lexio.dev
API (Edge Functions & SDK)
api.lexio.dev
Documentation
docs.lexio.dev
Status page
status.lexio.dev
## 1.2 SSL and DNS
All subdomains managed in Cloudflare. Proxy enabled (orange cloud) on all subdomains except status.lexio.dev. SSL mode: Full (Strict) on all proxied records. HSTS enabled on apex domain with includeSubDomains. Cloudflare provides TLS, DDoS mitigation, and WAF at zero additional cost.
NOTE: Full (Strict) is required - not Flexible. Flexible sends unencrypted HTTP to Vercel which returns a redirect loop. Full Strict validates the origin certificate issued by Vercel and Supabase.

# 2. Security Model
## 2.1 Private Schema Pattern
All application tables reside in the private schema. PostgREST is configured to expose only the api schema. The browser never sees table names, column names, or schema structure. The api schema exposes only named views with restricted column sets.
SECURITY: Never expose raw private schema tables to PostgREST. The PostgREST introspection endpoint at /rest/v1/ lists all exposed tables and columns. Limiting to the api schema prevents complete schema mapping from the browser.
Schema
Contents and access rule
private schema
All 12 application tables. Never in PostgREST scope. Accessible only from Edge Functions (service role key) and Database Functions.
api schema
Named views only. Each view exposes only columns safe for the frontend. Sensitive columns (key_hash, byok_encrypted_key, invocation_url, signing_secret) never appear in any api view.
auth schema
Managed by Supabase Auth. Application reads it only via joins inside Database Functions.
## 2.2 All Writes via Edge Functions
The frontend Supabase client (anon key) is used for reads against api schema views only. Every create, update, delete, and complex operation calls a Supabase Edge Function authenticated with the session JWT. Edge Functions execute with the service role key which bypasses RLS.
SECURITY MITIGATION: Since RLS is bypassed by the service role key, all Edge Functions MUST enforce strict multi-tenant isolation. A shared middleware utility (e.g. in `_shared/auth.ts`) must extract the user's organisation_id from their JWT and validate it against the target organisation_id of the resource before executing any reads or writes. 
**REPLACED:** The `on-user-signup` Auth webhook pattern is replaced by a Supabase Auth Hook (see Section 2.4). The Auth Hook runs synchronously inside the auth transaction, so the JWT is only issued after the org row is committed. This eliminates the race condition entirely — no frontend "Provisioning Workspace..." polling is needed.

## 2.4 Auth Hook Pattern (replaces on-user-signup webhook)

The `on-user-signup` function is implemented as a **Supabase Auth Hook** (`custom_access_token` hook), not as an async Auth webhook. This change is required to eliminate the JWT-before-org race condition.

**Mechanism:** Supabase Auth Hooks run synchronously inside the auth transaction before the JWT is issued. The hook:
1. Creates the `private.organisations` row (slug derived from email domain or user-chosen name)
2. Creates the `private.users` row linked to `auth.users.id`
3. Stamps `app_metadata.organisation_id` onto the JWT claims

The JWT is only returned to the client after both rows are committed. If org or user creation fails, the auth transaction rolls back and the user sees a signup error — no partial state exists.

**Exemption from `resolveAuthContext`:** The Auth Hook executes in the Supabase Auth runtime, not as an Edge Function. It connects via the service role key directly. It does not pass through `_shared/auth.ts` middleware.

---

## 2.3 Realtime Security Architecture

Because `comparisons` and `comparison_results` reside in the private schema, the frontend cannot subscribe to them via standard Supabase Realtime (which uses the anon key against the PostgREST-scoped `api` schema).

### Mechanism: pg_notify → Supabase Broadcast

A PostgreSQL database trigger on `comparison_results` fires on every `INSERT` and `UPDATE`. The trigger calls `pg_notify` with a channel name scoped to the comparison:

```sql
CREATE OR REPLACE FUNCTION notify_comparison_result()
RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify(
    'comparison_result:' || NEW.comparison_id::text,
    json_build_object(
      'comparison_id', NEW.comparison_id,
      'model_id',      NEW.model_id,
      'status',        (SELECT status FROM private.comparisons WHERE id = NEW.comparison_id),
      'composite_score', NEW.composite_score,
      'latency_ms',    NEW.latency_ms,
      'cost_usd',      NEW.cost_usd
    )::text
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER comparison_result_notify
AFTER INSERT OR UPDATE ON private.comparison_results
FOR EACH ROW EXECUTE FUNCTION notify_comparison_result();
```

Supabase Realtime listens to `pg_notify` channels and forwards messages to authenticated WebSocket clients via its Broadcast feature.

### Channel Authorization

The frontend subscribes to a **comparison-scoped channel** using the user's session JWT:

```typescript
const channel = supabase.channel(`comparison_result:${comparisonId}`, {
  config: { broadcast: { self: false } }
});
```

The Supabase Realtime server validates the JWT on `SUBSCRIBE`. The channel name (`comparison_result:<uuid>`) is treated as an access token — a valid JWT is required to connect, but the channel name itself provides comparison-level scoping.

**SECURITY REQUIREMENT:** Before the frontend receives a `comparison_id`, ownership must be validated server-side. `run-comparison` only returns a `comparison_id` after confirming the requesting org owns it. Additionally, a server-side authorization check MUST be performed on `SUBSCRIBE` via a Supabase Realtime authorization function (or a lightweight DB function `validate_comparison_access(comparison_id uuid, org_id uuid) RETURNS boolean`) that verifies the JWT's `organisation_id` matches `comparisons.organisation_id` before the channel is activated. Without this check, a user with a valid JWT who guesses a foreign `comparison_id` can subscribe and receive score metadata.

```sql
-- supabase/functions/_shared: called on Realtime SUBSCRIBE
CREATE OR REPLACE FUNCTION validate_comparison_access(
  p_comparison_id uuid,
  p_org_id uuid
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM private.comparisons
    WHERE id = p_comparison_id
      AND organisation_id = p_org_id
  );
$$;
```

### Payload Size Limits

`pg_notify` has an **8 KB hard limit** per notification. The trigger payload is intentionally minimal (IDs + numeric scores + status enum only). **Full `output_text` is never included in the notify payload** — the frontend fetches the full result via a REST call to `api.my_comparison_results` after receiving the score notification.

| Field | Included in notify | Rationale |
|---|---|---|
| `comparison_id` | ✅ | Required for routing |
| `model_id` | ✅ | Required for column identification |
| `status` | ✅ | Drives UI state machine |
| `composite_score` | ✅ | Drives winner badge |
| `latency_ms`, `cost_usd` | ✅ | Small numerics, drive summary cards |
| `output_text` | ❌ | Can be KB→MB. Fetched separately. |
| `scores` (full jsonb) | ❌ | Fetched separately after completion |

### Backpressure & Fallback Polling

Supabase Realtime does not guarantee delivery under high connection load. The frontend MUST implement a fallback:

1. **Subscribe** to the Realtime channel on comparison submission.
2. **Start a polling timer** at T+5s from submission: `GET /functions/v1/sdk-list-comparisons?id=<id>` every 3 seconds.
3. **Realtime wins** — if a message arrives, cancel the polling timer and update state.
4. **Polling wins** — if polling detects `status = complete` before Realtime fires, update state and unsubscribe from the channel.
5. **Timeout** — if neither fires within 120 seconds, mark the comparison as timed out in UI and prompt the user to refresh.

This dual-path design ensures the Compare workspace remains functional even if the Realtime WebSocket connection is dropped or the `pg_notify` trigger fails silently.



# 5. Pricing and Billing
## 5.1 Billing Philosophy (Supabase Model)
Lexio pricing mirrors Supabase's model in three key ways. First: the free tier is genuinely functional - a solo developer can build and ship a real integration on free. Second: the Pro tier ($25/month) is priced to be an easy individual expense approval - below the threshold most developers need manager sign-off for. Third: the Team tier is priced per organisation not per seat, matching how Supabase charges - teams should not be penalised for adding members.
## 5.2 Plan Details
Plan
Price
Intended for
Plan
Price
Intended for
Free
$0 / month forever
Solo developers evaluating or building hobby projects. No credit card required. Includes basic scoring. (Note: BYOK is not supported on Free).
Pro
$25 / month
Individual developers and small teams. Includes BYOK (Bring Your Own Key), higher limits, advanced scoring, webhooks, and longer history. Billed monthly. Cancel anytime.
Team
$599 / month
Engineering teams with up to 25 members included ($20/month per additional member). Includes dedicated Slack support channel, SLA response time, and custom eval models via configuration.
Enterprise
Custom contract
Large orgs needing SSO, custom rate limits, dedicated infrastructure, audit logs, security review, and MSA. Minimum 12-month term.
## 5.3 Usage-Based Overage (Pro and Team)
Token usage above the monthly plan limit is charged at $0.50 per million tokens (blended across all providers). Overage is calculated hourly by the check-quotas Edge Function, accumulated in Postgres, and invoiced incrementally via Stripe metered billing. Organisations can set a hard cap to block requests instead of incurring overage - this matches Supabase's spend cap feature exactly.
## 5.4 Stripe Integration
Concern
Implementation
Subscription creation
On plan upgrade: create-billing-portal Edge Function creates Stripe Customer, creates Subscription with the plan price ID, returns checkout session URL for redirect.
Subscription management
All plan changes and cancellations via Stripe Customer Portal (create-billing-portal returns portal session URL). Lexio never builds its own plan change UI.
Overage billing
Pro and Team: Stripe metered price attached to subscription. check-quotas writes to billing_hourly_ledger (one row per org per UTC hour) and calls stripe.subscriptionItems.createUsageRecord({ action: 'increment', idempotencyKey: '{org_id}:{period_start_unix}' }). If check-quotas is retried, the existing ledger row (identified by UNIQUE on organisation_id + period_start) prevents a duplicate Stripe call. A weekly reconcile-billing job compares DB ledger totals vs Stripe invoice line items and flags mismatches > 5%.

Webhook handling
handle-stripe-webhook Edge Function processes: customer.subscription.updated (update org plan + limits in DB), customer.subscription.deleted (downgrade to free), invoice.payment_failed (set payment_failed flag in DB, show banner in dashboard).
Free tier
No Stripe customer created. No credit card collected. Org stays on free plan until they click Upgrade.
## 5.5 Billing UI (Supabase-style)
The billing page at /app/settings/billing mirrors Supabase's billing page layout exactly: current plan shown as a card at top, usage metrics with progress bars below, cost breakdown, and an upgrade/manage button. The Stripe Customer Portal handles all payment method changes, invoice history, and plan modifications - Lexio never builds payment forms.

# 7. CI/CD Pipeline
## 7.1 Repository Structure
Path
Contents
/
Monorepo root. .github/workflows/, supabase/, sdk/
/frontend/
Next.js 15 application. Vercel project root.
/supabase/migrations/
SQL files: timestamp_description.sql. Applied in order by Supabase CLI.
/supabase/functions/
One directory per Edge Function. Shared utilities in _shared/.
/supabase/functions/_shared/
auth.ts, rate-limit.ts, providers.ts, crypto.ts, plan-defaults.ts
/supabase/storage/
model-configurations.json. Committed to git. Source of truth for model data.
/sdk/typescript/
TypeScript SDK. Published to npm as @lexio/sdk. Includes `lexio` CLI binary (bin/lexio).
/sdk/python/
Python SDK. Published to PyPI as lexio-sdk. Includes `lexio` CLI entry point (console_scripts).
## 7.2 Branch Strategy
Branch
Behaviour
main
Production. Auto-deploys disabled - GitHub Actions controls deploy ordering. Branch protection: all CI checks must pass, PR required.
develop
Staging. Auto-deploys to staging Supabase project and Vercel preview on push. Used to validate migrations before production.
feature/* fix/* chore/*
Development branches. CI runs on push. Vercel creates preview deployment. No database changes.
## 7.3 PR Workflow (.github/workflows/pr.yml)
Triggered: push to any branch, pull_request targeting main or develop. Four parallel jobs:
Job
Steps
Job: frontend-checks
npm ci, next lint, tsc --noEmit, vitest run, next build (validates bundle)
Job: edge-function-checks
deno lint, deno check on all Edge Function TypeScript, deno test for _shared utilities
Job: migration-safety
supabase db lint, supabase db diff against staging to verify expected schema changes only
Job: integration-tests (after above 3)
supabase start (local stack), supabase db reset --local, run Playwright E2E tests covering auth flow, prompt CRUD, comparison submission, rate limit responses, supabase stop
## 7.4 Staging Deploy (.github/workflows/deploy-staging.yml)
Triggered: push to develop. All PR workflow jobs run first, then:
- supabase db push --linked (staging project) - apply pending migrations
- supabase functions deploy --project-ref {staging_id} - deploy all 16 Edge Functions
- vercel deploy --target preview - deploy frontend to Vercel staging URL
- Smoke tests: verify /health-check, auth flow, model_configurations count, rate limit header presence
## 7.5 Production Deploy (.github/workflows/deploy-production.yml)
Triggered: push to main (only via merged PR). Staging deploy must have succeeded for same commit SHA.
Job 1 - Pre-deploy check
- supabase db diff against production - alert if any migration contains DROP TABLE or DROP COLUMN (requires manual approval step in GitHub Actions)
- Verify staging smoke tests passed for this commit
Job 2 - Migrate (needs pre-deploy)
- supabase db push --linked (production project)
- Verify migration: run a SELECT against new tables/columns to confirm schema updated
- Pipeline stops here on failure - no code deploys without successful migration
Job 3 - Deploy (needs migrate)
- supabase functions deploy --project-ref {production_id} - all 16 Edge Functions
- vercel deploy --prod - Next.js frontend
- Both run in parallel after migration confirms
Job 4 - Post-deploy (needs deploy)
- Smoke tests against production
- On failure: vercel rollback (instant, no rebuild), re-deploy Edge Functions from previous git tag
- Database migrations are never rolled back automatically - fix-forward only
## 7.6 SDK Publish (.github/workflows/sdk-publish.yml)
Triggered: push to main where /sdk/ files changed. Checks version bump before publishing.
- TypeScript SDK: compare package.json version to npm registry. If higher: npm publish with OIDC provenance.
- Python SDK: compare pyproject.toml version to PyPI. If higher: poetry publish with Trusted Publisher (no stored API token).
- Create GitHub Release with auto-changelog from commits since last tag.
## 7.7 Secrets
Secret
Location
Used by
Secret
Location
Used by
SUPABASE_ACCESS_TOKEN
GitHub Actions
Supabase CLI auth for all supabase commands
SUPABASE_PRODUCTION_PROJECT_ID
GitHub Actions
Production deploy commands
SUPABASE_STAGING_PROJECT_ID
GitHub Actions
Staging deploy commands
VERCEL_TOKEN
GitHub Actions
vercel deploy commands
VERCEL_ORG_ID + VERCEL_PROJECT_ID
GitHub Actions
Vercel CLI project identification
ANTHROPIC_API_KEY
Supabase Edge Function secrets
run-comparison, score-outputs - hosted key
OPENAI_API_KEY
Supabase Edge Function secrets
run-comparison - hosted key
GOOGLE_API_KEY
Supabase Edge Function secrets
run-comparison - hosted key
BYOK_MASTER_ENCRYPTION_KEY
Supabase Edge Function secrets
generate-api-key (encrypt), run-comparison (decrypt)

UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
Supabase Edge Function secrets
validate-request, refresh-rate-limit-cache, run-comparison, refresh-model-configs, bust-rate-limit-cache

QSTASH_TOKEN + SIGNING_KEY
Supabase Edge Function secrets
submit-comparison (publish), run-comparison + deliver-webhook (validate callback)
STRIPE_SECRET_KEY + WEBHOOK_SECRET
Supabase Edge Function secrets
handle-stripe-webhook, create-billing-portal
NEXT_PUBLIC_SUPABASE_URL
Vercel env vars (public)
Next.js Supabase client - safe to expose
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
Vercel env vars (public)
Next.js Supabase client - modern publishable key (sb_publishable_...). Replaces legacy anon key. Independently rotatable.
End of document. Version 2.0 - June 2026.