# API Usage Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (chosen for this project) or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A page where an org sees how many SDK/API calls it made, how many succeeded and how many failed (and why), by hour or day, per API key, per prompt, per route and per SDK version.

**Architecture:** Everything is read from `private.api_request_log` (PR #99). Two small write-time additions make the data answerable (prompt slug, SDK version). One SQL function (`private.usage_summary`) computes the whole page in a single org-scoped round trip; a thin backend route validates the filters and calls it; a new frontend page renders it.

**Tech Stack:** FastAPI, Postgres (plpgsql), supabase-py, Next.js 16 + React 19 + Tailwind 4 + shadcn/ui + recharts.

**Spec:** `docs/superpowers/specs/2026-11-30-production-hardening-design.md` (section 2). Builds on main after #99 (request log), #100 (promotions) and #101 (private schema closed to client roles).

## Global Constraints

- Branch `feat/api-usage-dashboard` in its own git worktree from `main`; never push to `main`.
- **Only verified requests are attributed to an organisation.** A row counts for an org only if its `org_id` was set from a verified credential (a valid API key or a signed-in user's token). Never attribute by a key prefix: the prefix is shown in the dashboard, so anyone could send junk with another org's prefix and inject fake failures into that org's numbers.
- Schema changes only through `supabase/migrations/`; the timestamp must sort after the newest migration on `main` (currently `20261130120000`); use `20261130130000`.
- The new SQL function follows the privilege rules in `CLAUDE.md` ("Tenant isolation rules"): `REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role`. Verify with the access-check queries in `docs/operations.md` and `supabase/tests/manual/private_schema_exposure.sql`.
- The route reads through the service client (never the signed-in user's client: it has no table access) with the organisation taken from the JWT, never from a request parameter.
- "SDK/API invocation" = a request whose route starts with `/sdk/`; queue-job rows (`method = 'JOB'`) are excluded; `GET /health` is not logged.
- Succeeded = status < 400. Failed = status >= 400, split into **auth** (401, 403), **rate limited** (429), **client** (other 4xx) and **server** (>= 500).
- Time is UTC. Ranges: `24h` (hourly buckets), `7d` and `30d` (daily buckets); retention is 30 days.
- Never store or show raw API keys or prompt template text. The log keeps only the 16-char key prefix (operator use only, never used to attribute) and a validated prompt slug.
- Local SQL checks: throwaway Postgres container `pr2-sqltest` (port 54399, password `postgres`, user `supabase_admin`); production-like state via `prod_like_setup.sql` in the session scratchpad; the repo's migrations cannot be fully replayed (pre-existing), apply what you need with errors tolerated.
- Backend tests: `cd backend && pytest` (386 on main at plan time; use the count on `main` at branch time). Frontend: `npx tsc --noEmit`, `npm run lint` (one known pre-existing error in `app/(auth)/login/page.tsx`), `npm run build` with dummy `NEXT_PUBLIC_*` values.
- Before writing any chart or dashboard UI, load the `dataviz` and `frontend-design` skills and follow `frontend/CLAUDE.md` (dark technical theme, teal primary, CSS variables over hard-coded hex). Read the relevant guide in `frontend/node_modules/next/dist/docs/` for anything beyond the patterns in `app/app/usage/page.tsx` (`frontend/AGENTS.md` requires it).

## Review Focus

- Org A requests usage while org B has rows: only A's numbers; a foreign `api_key_id` filter returns zeros, never B's data (Task 2 SQL test, Task 3 route test).
- **Spoofing:** rows with `org_id` NULL that carry org A's key prefix (unverified bad keys) are counted for nobody, including A; a 429 is attributed to an org only when that credential was verified on that request or recently (Task 1 tests, Task 2 SQL test).
- An empty range (no rows): all zeros, `success_rate` null, empty arrays, no division by zero, no error (Task 2 SQL test, Task 3 route test).
- Boundary statuses: 200, 204, 302 are succeeded; 400, 401, 403, 404, 422, 429, 500, 503 each land in exactly one failure class and nowhere else; JOB rows and non-`/sdk/` routes are excluded by default (Task 2 SQL test).
- Volume: 100,000 rows in an org over 30 days summarise in well under a second on the local database and use the `(org_id, created_at)` index (Task 2 verification step).
- The page must say plainly that calls rejected for an unknown or wrong key cannot be tied to an organisation and are not shown (Task 4).

---

## File Structure

- Create `supabase/migrations/20261130130000_api_usage.sql`, `supabase/tests/manual/usage.sql`.
- Modify `backend/app/tracing.py`, `backend/app/middleware/logging.py`, `backend/app/middleware/rate_limit.py`, `backend/app/services/request_log.py`, `backend/app/auth/api_key.py`, `backend/app/routes/sdk/prompts.py`, `backend/app/routes/sdk/promotions.py`, `backend/app/routes/dashboard/__init__.py`.
- Create `backend/app/routes/dashboard/usage.py`.
- Frontend: create `frontend/app/app/api-usage/page.tsx` and small components under `frontend/components/usage/`; modify `frontend/components/layout/Sidebar.tsx`, `frontend/types/index.ts`, `frontend/CLAUDE.md`.
- Docs: `docs/architecture.md`, `docs/operations.md`, `docs/known-limitations.md`, `README.md`, `CLAUDE.md`.
- Tests: `backend/tests/test_tracing_usage_fields.py`, `backend/tests/test_usage_route.py`.

---

### Task 1: Record what the dashboard needs, at request time

**Files:** the tracing, logging middleware, rate-limit, request-log, api-key and route files above; the migration (columns only here); test `backend/tests/test_tracing_usage_fields.py`.

**Interfaces:**
- Produces:
  - Migration part 1: `ALTER TABLE private.api_request_log ADD COLUMN prompt_slug text, ADD COLUMN sdk_version text;` (the table is service-role only; keep it that way).
  - `TraceState.prompt_slug: str | None = None`, `TraceState.sdk_version: str | None = None`; `tracing.set_prompt(slug: str | None) -> None` (stores it only when it matches `^[a-z0-9][a-z0-9\-_]{0,63}$`); `tracing.set_key_prefix(prefix: str) -> None` (stores only values that start with `lx_` and are at least 16 characters, truncated to 16; never overwrites a prefix already set; operator information only, never used to attribute).
  - `TracingMiddleware` reads `x-lexio-sdk-version` and stores it as `sdk_version` when it matches `^[A-Za-z0-9._-]{1,32}$`.
  - `record_request` writes `prompt_slug` and `sdk_version`.
  - `resolve_api_key` records the key prefix only when `raw_key` starts with `lx_` (fixes the PR #99 deferred minor: a pasted third-party key must not be stored).
  - `RateLimitMiddleware`: when it is about to answer 429, attribute the call **only if the credential is verified**: look up Redis key `lx:{environment}:keyorg:{rate_key}` (value `"<org_id>|<api_key_id>"`, or `"-"` for "checked, not verifiable", TTL 120 s); if absent and this is the first rejected request in the window (`count == limit + 1`), verify the credential once with `resolve_api_key(raw_key, service_client)` and cache the outcome; when an org is known call `tracing.set_actor(org_id=..., actor_type="api_key", actor_id=<key id>, api_key_id=<key id>)`. Redis unavailable or any error: leave the 429 unattributed (never block or slow the 429).
  - `GET /sdk/prompts?slug=` calls `set_prompt(slug)`; the promote/rollback/promotions routes call `set_prompt(prompt["slug"])` after resolving the prompt.

- [ ] **Step 1: Write failing tests** (`test_tracing_usage_fields.py`, style of `test_tracing_middleware.py`): `test_sdk_version_header_is_recorded`; `test_malformed_sdk_version_is_dropped` (spaces, 40 chars, `;`); `test_set_prompt_accepts_valid_slug_and_ignores_junk`; `test_get_prompts_with_slug_records_the_slug`; `test_promote_route_records_the_resolved_slug`; `test_set_key_prefix_only_accepts_lx_keys` (a valid `lx_live_...` value is truncated to 16 chars; `sk-ant-api03-xxxxxxxxxxxx`, `short`, empty are ignored; an existing prefix is not overwritten); `test_resolve_api_key_does_not_record_a_foreign_key_prefix`; `test_record_request_writes_the_new_columns`; rate limiter: `test_429_for_a_verified_key_is_attributed_to_its_org` (first rejected request verifies once and caches, a second rejected request reads the cache and does not call the verifier again), `test_429_for_an_unverifiable_credential_stays_unattributed` (junk key carrying another org's real prefix: no org on the row, and the "-" outcome is cached), `test_429_attribution_survives_redis_errors_by_staying_unattributed`, `test_verification_runs_at_most_once_per_window_per_credential`.
- [ ] **Step 2:** Run `cd backend && ../.venv-bt/bin/pytest tests/test_tracing_usage_fields.py -q --no-cov` (create the venv first in a new worktree). Expected: FAIL.
- [ ] **Step 3:** Implement as specified.
- [ ] **Step 4:** Run the new file and the full suite. Expected: PASS (update `test_auth_tracing.py` only where it asserted a prefix for a non-`lx_` key).
- [ ] **Step 5:** Commit `feat(usage): record prompt slug and SDK version; attribute 429s only for verified keys`.

---

### Task 2: `private.usage_summary` (tested on a local database)

**Files:** extend the migration; create `supabase/tests/manual/usage.sql`.

**Interfaces:**
- Produces `private.usage_summary(p_org_id uuid, p_from timestamptz, p_to timestamptz, p_bucket text, p_api_key_id uuid DEFAULT NULL, p_prompt text DEFAULT NULL, p_sdk_only boolean DEFAULT true) RETURNS jsonb`. `SECURITY DEFINER`, `SET search_path = private, pg_temp`, `REVOKE ALL ... FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE ... TO service_role`. `p_bucket` is `'hour'` or `'day'` (anything else raises). Result:
  - `totals`: `{requests, succeeded, failed, failed_by: {auth, rate_limited, client, server}, success_rate}` (`success_rate` is a number between 0 and 1, or null when there are no requests).
  - `latency`: `{p50_ms, p95_ms}` (null when empty).
  - `series`: one entry per bucket between `p_from` and `p_to` (empty buckets included): `{t, succeeded, failed}`, `t` an ISO UTC timestamp.
  - `by_key`: up to 20, `{api_key_id, name, key_prefix, requests, failed}` by requests desc (`name` null when the key no longer exists).
  - `by_prompt`: up to 20, `{slug, requests, failed}` (rows with a slug only).
  - `by_route`: up to 20, `{route, requests, failed, p95_ms}`.
  - `by_sdk_version`: up to 10, `{sdk_version, requests, failed}` (null version reported as `"none"`, i.e. raw REST).
  - `recent_failures`: the 20 newest rows with status >= 400, `{request_id, route, method, status, error_code, key_name, key_prefix, prompt_slug, created_at}`.
- Rows counted: `org_id = p_org_id AND created_at >= p_from AND created_at < p_to AND method <> 'JOB'` and, when `p_sdk_only`, `route LIKE '/sdk/%'`. Optional filters `p_api_key_id` (matches `api_key_id`) and `p_prompt` (matches `prompt_slug`) are ANDed on. Rows with a NULL `org_id` are never counted.

- [ ] **Step 1:** Write `supabase/tests/manual/usage.sql` (one transaction, rolled back, `RAISE EXCEPTION` on any failed assertion, like `promotions.sql`). Fixtures: two orgs with a key each; rows covering 200, 204, 302; 400, 401, 403, 404, 422, 429, 500, 503; a JOB row; a `/dashboard/...` row; rows of the other org; **unattributed rows (NULL org) that carry org A's key prefix**; rows spread across hours and days. Assertions: totals and every `failed_by` class exactly; org B sees none of A's rows and vice versa; the NULL-org rows are counted for nobody (not for A either); JOB and non-`/sdk/` rows excluded by default and included with `p_sdk_only = false` (JOB still excluded); `p_api_key_id` of org B's key used by org A returns zeros; `p_prompt` filter; series has one entry per bucket including empty ones and sums to the totals; percentiles on a known latency set; empty range returns zeros, null `success_rate`/percentiles and empty arrays; invalid `p_bucket` raises; `has_function_privilege` is false for `anon` and `authenticated` and true for `service_role`.
- [ ] **Step 2:** Apply Task 1's columns to the local container, run the script. Expected: FAIL (function missing).
- [ ] **Step 3:** Implement the function in the migration (CTEs over one filtered row set).
- [ ] **Step 4:** Re-run the script. Expected: all assertions pass. Then the **volume check**: in a transaction insert 100,000 rows for one org over 30 days (`generate_series`), `EXPLAIN (ANALYZE)` the 30d call; ledger the timing and whether `api_request_log_org_created_idx` is used. Expected: well under 1 s; if not, add an index or restructure first. Also re-run `private_schema_exposure.sql` (the new function must be closed to client roles).
- [ ] **Step 5:** Commit `feat(usage): usage_summary SQL function`.

---

### Task 3: `GET /dashboard/usage`

**Files:** create `backend/app/routes/dashboard/usage.py`; modify `backend/app/routes/dashboard/__init__.py`; test `backend/tests/test_usage_route.py`.

**Interfaces:**
- Consumes: Task 2 via `_service_client().schema("private").rpc("usage_summary", {...}).execute().data`.
- Produces `GET /dashboard/usage` (dependency `get_user_context`; role member or above else 403). Query: `range` in `24h|7d|30d` (default `7d`), `api_key_id` (UUID), `prompt` (slug pattern), `scope` in `sdk|all` (default `sdk`). Invalid values: 422. Response: the function's JSON plus `{"range": {"key": "7d", "from": iso, "to": iso, "bucket": "day"}}`. `p_org_id` is always `ctx.org_id`; `p_to` is now (UTC), `p_from` is now minus the range; bucket `hour` for `24h`, otherwise `day`.

- [ ] **Step 1: Write failing tests** (`backend/tests/fakes.py` FakeDb with a canned `rpc_result`): `test_usage_defaults_to_seven_days_sdk_scope_daily_buckets`; `test_usage_24h_uses_hourly_buckets`; `test_usage_all_scope_sets_sdk_only_false`; `test_usage_passes_filters`; `test_usage_org_comes_from_the_token_not_the_query` (an `org_id` query parameter is ignored); `test_usage_rejects_bad_range_key_prompt_and_scope` (422, RPC not called); `test_usage_viewer_is_forbidden` (403), member/admin/owner allowed; `test_usage_requires_auth_401`; `test_usage_returns_the_function_json_plus_range`; `test_usage_database_error_is_500_without_leaking_details`; plus the static guard `tests/test_user_client_private_access.py` must still pass (no read through the user client).
- [ ] **Step 2:** Run `cd backend && ../.venv-bt/bin/pytest tests/test_usage_route.py -q --no-cov`. Expected: FAIL.
- [ ] **Step 3:** Implement the route; register it in `routes/dashboard/__init__.py`.
- [ ] **Step 4:** Run the file and the full suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(usage): GET /dashboard/usage`.

---

### Task 4: The page

**Files:** create `frontend/app/app/api-usage/page.tsx` and components in `frontend/components/usage/` (KPI row, series chart, failure breakdown, breakdown tables, recent failures); types in `frontend/types/index.ts`; modify `frontend/components/layout/Sidebar.tsx` (nav item "API usage", active on `/app/api-usage`) and `frontend/CLAUDE.md` (route map).

**Interfaces:**
- Consumes: Task 3 via `callFunction<UsageResponse>("dashboard/usage?range=7d&...", undefined, "GET")` (the name is appended to the base URL as is). Filters: range segmented control (24h / 7d / 30d), API key select (from `api.my_api_keys`), prompt select (from `api.my_prompts`), "All API traffic" toggle (`scope=all`).
- Produces: KPI row (Requests, Succeeded, Failed, Success rate, p95 latency); a succeeded/failed time series (recharts stacked bars, accessible colours per the `dataviz` skill, tooltips with exact counts); a "why calls failed" breakdown (auth / rate limited / client / server) with a one-line plain explanation each; tables by API key, prompt, route and SDK version (failed count and share per row); a recent-failures list with request id (copy button), time, route, status, error code, key; states for loading, error (with retry) and no data ("No API calls in this period"); and a visible note: "Calls rejected for an unknown or incorrect key can't be tied to an organisation and aren't shown here." Local time displayed with the UTC time in a `title`.

- [ ] **Step 1:** Load the `dataviz` and `frontend-design` skills; read the Next.js docs as noted in Global Constraints.
- [ ] **Step 2:** Implement the page and components; one chart or table type per file.
- [ ] **Step 3:** Run `cd frontend && npx tsc --noEmit && npm run lint`. Expected: clean apart from the known login-page lint error.
- [ ] **Step 4:** Run `npm run build` with dummy `NEXT_PUBLIC_*` values. Expected: compiles, `/app/api-usage` listed.
- [ ] **Step 5:** Exercise the page in the connected Chrome after deploy (the user signs in; never enter credentials): all states render, filters change the numbers, a request made with a test key appears. Before deploy, render the components with fixture data (empty, loading, error, full) in a throwaway script to check none throws. Commit `feat(frontend): API usage page`.

---

### Task 5: Docs and full verification

**Files:** `docs/architecture.md` (usage section: definitions, verified-only attribution, columns), `docs/operations.md` (how to read it, retention), `docs/known-limitations.md`, `README.md` (REST table), `CLAUDE.md` (route and table notes).

- [ ] **Step 1:** Update the docs. State the definitions (what counts as an SDK/API call, what succeeded/failed mean), that only verified calls are attributed, that calls with an unknown, wrong or revoked key cannot be attributed (a revoked key's hash is deleted on revocation, so its use cannot be verified; retaining that hash on revoke would allow it, listed as a follow-up) and so are not shown to any organisation, that 429s are attributed only when the credential verified, that data is kept 30 days, and that unauthenticated requests without any key cannot be attributed.
- [ ] **Step 2:** Run `cd backend && ../.venv-bt/bin/pytest -q --no-cov`, the frontend checks from Task 4, and the SQL scripts (`usage.sql`, `promotions.sql`, `private_schema_exposure.sql`) on the local container. Expected: all green; record counts in the ledger.
- [ ] **Step 3:** Smoke-test the backend with a stubbed database: `GET /dashboard/usage` with each role, bad parameters, and every response carrying `X-Request-ID`.
- [ ] **Step 4:** Commit `docs: API usage dashboard`; push and open the PR.
