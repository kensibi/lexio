# Lexio production hardening: design

Date: 2026-11-30. Status: awaiting approval.

## Intent

A real customer has onboarded and will wire Lexio into their CI/CD. Five
pieces make the platform operable and safe for that: tracing, usage
visibility, API-driven promotion and rollback, an MCP server, and a health
check that proves the whole product works.

## Goals

- Any operation can be traced end to end by one `request_id`.
- Usage (succeeded, failed, latency) is visible per org, key and prompt in the dashboard.
- A CI/CD pipeline can promote a prompt version to live, and roll back, with one authenticated call, safely and repeatably.
- The same operations are available through MCP, with the same authorization.
- A daily check exercises every major capability and alerts only on failure.

## Non-goals

- No approval workflow. Promotion is direct (decided by the owner).
- No external logging vendor.
- No billing or quota-enforcement changes.
- No new SDK language; SDKs gain promote/rollback methods only.

## Anti-goals (failure even if it "works")

- An API key from one org promoting or reading another org's prompts.
- A prompt-scoped key touching any other prompt in its own org.
- A retried CI job promoting twice or rolling back twice.
- Template text appearing in logs, audit rows or the request log.
- The health check leaving test data in production, or counting in customer metrics.

## Constraints

Vercel Hobby (no sub-daily crons, ~1 hour of platform logs, 300 s functions),
schema changes only through PR and the deploy pipeline, `private` schema plus
`api` views, prompt text only via the vault view/RPC, existing `get_any_context`
auth and `record_audit_event`. Backend tests are not run in CI, so run `pytest` locally.

## Approaches considered

| Area | Chosen | Rejected, and why |
|---|---|---|
| Logging | Request id plus a persisted `api_request_log` table | External vendor (cost, new secret); stdout only (Hobby keeps about an hour) |
| MCP | Hosted Streamable HTTP at `/mcp` inside FastAPI | npm stdio package (separate release path, local key handling, bypasses shared logging) |
| Promotion safety | Key scopes plus optional prompt allowlist, compare-and-swap, idempotency key | Approval step (owner rejected); trusting org scope alone (cannot restrict a CI key to one prompt) |
| Health check | Synthetic org and key, full lifecycle, cleanup in `finally` | Keep unauthenticated 401 probes (proves nothing about CRUD) |

## Design

### 1. Tracing (PR 1)

- Middleware reads `X-Request-ID` (validated, max 64 chars `[A-Za-z0-9-_]`) or generates a UUID; stores it in a `contextvar`; returns it in the response header.
- `record_audit_event` defaults `request_id` from the contextvar. `enqueue()` adds `request_id` to the payload; job workers restore it so jobs log under the originating id.
- Logs are JSON lines: `request_id`, `method`, `path`, `status`, `duration_ms`, `org_id`, `actor_type`, `actor_id`, `api_key_prefix`, `error_code`. Never bodies, never template text.
- Table `private.api_request_log` (org_id nullable, request_id, method, route template, status, latency_ms, api_key_id nullable, key_prefix, actor_type, error_code, created_at; indexes on org+time and request_id). Written in a background task after the response, failures swallowed. Rejected requests (401/403/429) are included; unauthenticated ones have null org and only the key prefix.
- Retention: a `pg_cron` job purges rows older than 30 days, like `lexio-retention-purge`.
- `GET /sdk/trace/{request_id}` (org-scoped) returns the log row, audit events and job statuses for that id.

### 2. Usage dashboard (PR 2)

- Reads `api_request_log`. `sdk_invocations` stays for prompt-fetch analytics; the existing usage view migration is replaced by views over the new table.
- Endpoint `GET /dashboard/usage` (JWT, role member or higher): totals, succeeded (2xx/3xx), failed split into auth (401/403), rate-limited (429), client (other 4xx), server (5xx); p50/p95 latency; series by day; breakdown by API key, prompt slug and route; filters for range, key and prompt.
- Frontend page `Usage` under the dashboard: KPI row, success/failure time series, breakdown tables, a recent-failures list showing request ids that link to the trace view.

### 3. Promote and rollback (PR 3)

Authorization:
- Key scopes gain `promote` (separate from `write`). `ApiKeyContext` gains `prompt_ids` (null means the whole org). New column `api_keys.allowed_prompt_ids uuid[]`.
- Every call resolves the prompt and verifies `prompt.org_id == ctx.org_id` before anything else, and, for a key with `prompt_ids`, that the prompt is in the list. Mismatch returns 404 (not 403) so ids in other orgs are not revealed.
- Users (JWT) need role admin or higher, as the dashboard has today.

Endpoints (JWT or API key):
- `POST /sdk/prompts/{prompt_id}/promote` body `{version_id | version_number, expected_current_version?: int, dry_run?: bool}`, header `Idempotency-Key`.
- `POST /sdk/prompts/{prompt_id}/rollback` body `{to_version?: int, expected_current_version?: int}`; default target is the previously live version.
- `GET /sdk/prompts/{prompt_id}/promotions` lists history (who, key, from, to, request_id, time).
- Promotion is atomic in one SQL function (new `private.promote_version_for_org(org_id, prompt_id, version_id, actor...)`). It locks the prompt row, enforces `expected_current_version` (409 on mismatch), writes a `private.promotion_events` row, flips the stable pointer, and is a no-op that reports `already_live: true` when the target is live.
- Idempotency: `Idempotency-Key` stored with the response for 24 h; a replay returns the original result.
- Dry run validates authorization and the target and returns what would change.
- Every outcome writes an audit event with `request_id` and the actor's key id.
- Webhook events `prompt.promoted` and `prompt.rolled_back`: build the `deliver_webhook` job (HMAC signature, retries with backoff, delivery log), enqueued from the promote function.
- SDK (TS and Python): `promote()` and `rollback()`. A small CLI command `lexio promote <slug> --version N --expect M` for pipelines, plus a documented GitHub Actions example in `docs/`.

### 4. MCP server (PR 4)

- Official `mcp` Python SDK, Streamable HTTP, mounted at `/mcp` in the FastAPI app. Authentication via `x-api-key` / bearer using the same `get_any_context`; each tool calls the same service functions as the REST routes, so scope, org and prompt-allowlist checks are shared, not duplicated.
- Tools: `list_prompts`, `get_prompt`, `create_prompt`, `update_prompt`, `delete_prompt`, `list_versions`, `create_version`, `promote_version`, `rollback_version`, `get_promotion_history`. Read tools need `read`; mutating tools need `write`; promote and rollback need `promote`.
- Every tool call is logged and audited with the request id and `actor_type=api_key` plus `via=mcp`. Template text is returned to the caller but never logged.
- Rate limiting and quota use the existing middleware.

### 5. Health check (PR 5)

- A synthetic org `lexio-healthcheck` with a key holding read, write and promote scopes, stored as Edge Function secrets. Excluded from customer-facing usage and quotas by an org flag.
- Replace the anon JWT embedded in the cron migration with a Vault secret. Move the recipient email to a secret.
- Lifecycle on each run: create prompt, create two versions, fetch through the SDK, promote v1 with `expected_current_version`, verify it is served, promote v2, roll back and verify v1 is served, replay an idempotent promote, check a cross-org key is denied (negative test), call the MCP `list_prompts`, check the queue and the database round trip, check the 401 paths, then delete. Deletion is in `finally`, and a sweeper removes any leftover `hc-*` prompts older than 1 h.
- Reports per step latency and status. Email only on failure, plus a weekly all-clear. The step list is also written to `api_request_log` via the normal path, so the check is itself traceable.
- Cost: negligible (one cron call and about 20 HTTP calls a day).

## Delivery

Five PRs, one branch and one git worktree each, in order 1, 3, 2, 4, 5 (PR 3 only needs PR 1's request id; the dashboard needs data to accumulate). Each PR: agent-implemented, tests added and run locally, Codex review, merge, pipeline watched. New migrations go only through the pipeline.

## Left to the builder

Exact column names, view definitions, the shape of the trace response, frontend component layout, and CLI flag details, as long as the behaviour above holds.

## Open assumptions (my calls, shout if wrong)

- "Team" means org; one key never spans orgs.
- 404 for cross-org or out-of-allowlist prompts.
- 30-day retention for the request log.
- `rollback` with no target goes to the previously live version recorded in `promotion_events`.
