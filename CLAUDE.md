# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repo layout

```
backend/       FastAPI monolith (Python 3.12+) — serves api.lexio.studio
frontend/      Next.js 16 App Router (React 19, Tailwind CSS 4, shadcn/ui)
sdk/           typescript/ (@kenlexio/sdk, tsc) and python/ (lexio-sdk)
supabase/      Migrations, email templates, config, and two Edge Functions (health-check, legacy on-user-signup)
docs/          architecture.md, operations.md, known-limitations.md, plus job/redis/DNS/email notes (index: docs/README.md)
ops/           Secret rotation policy and workflows
evaluator/     Bruno API request collections (no running service)
PRD/           Original requirement notes (not the source of truth; see PRD/README.md)
```

## Commands

### Backend

```bash
cd backend
pip install -e ".[dev]"
uvicorn app.main:app --reload          # API on :8000
python -m arq app.jobs.worker_settings.WorkerSettings  # ARQ worker (local/legacy only; production uses Vercel Queues)
pytest                                  # full suite with coverage
pytest tests/test_auth.py              # single file
pytest -k "test_health"                # single test
```

Requires `.env` with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_JWKS_URL`. Optional: `REDIS_URL` (set `REDIS_URL=none` to run without Redis; rate limits and quota then fail open) and `QUEUE_BACKEND` (`arq` default, `vercel`, or `inline` to run jobs in-process with no worker or Redis).

Backend suite: ~450 tests, all passing (coverage ~77%). `deploy-production.yml` runs it (and the frontend `tsc` type-check) in its `checks` job before migrating. `pr.yml` also has a `Backend Tests` job plus frontend `tsc` and lint, but the `PR Checks` workflow is currently disabled in the repository settings, so those do not run until it is re-enabled; run `pytest` yourself before opening a PR.

### Frontend

```bash
cd frontend
npm run dev        # :3000 with Turbopack
npm run build
npm run lint
npx tsc --noEmit   # type-check
npm test           # vitest unit tests
npx playwright test e2e/lexio-smoke.spec.ts  # smoke test (not yet in CI)
```

Requires `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_LEXIO_API_URL`.

### TypeScript SDK

```bash
cd sdk/typescript
npm run build       # tsc → dist/
npm run typecheck
```

### Python SDK

```bash
cd sdk/python
pip install -e ".[dev]"
pytest
```

### Supabase migrations

**Never apply migrations directly to the remote project.** All schema changes must go through a PR → merge to `main` → GitHub Actions (`deploy-production.yml`) which runs `supabase db push` automatically.

```bash
# Local dev only
supabase db push --local
```

## Architecture

### Request flow

```
Browser / SDK  →  frontend (Next.js)  →  callFunction() in lib/api.ts
                                       →  https://api.lexio.studio/{route}
                                       →  FastAPI (backend/app/main.py)
                                       →  Supabase Postgres (private schema)
                                       →  Vercel Queues (async jobs, `app/queue.py`)
                                       →  Upstash Redis (rate limits, quota, model-config cache)
```

The frontend calls the Python backend directly — not Supabase Edge Functions. `lib/api.ts → callFunction(name, body, method)` prepends `NEXT_PUBLIC_LEXIO_API_URL` and forwards the Supabase session JWT as `Authorization: Bearer`.

### Auth model

Two auth paths share `get_any_context` dependency:
- **User (JWT)**: Supabase session token → `verify_jwt()` → `UserContext{user_id, org_id, role, jwt_token}`
- **API key**: `x-api-key: lx_...` header → SHA-256 hash lookup in `private.api_keys` → `ApiKeyContext{org_id, api_key_id, scopes}`

`get_user_context` requires JWT only. `require_role("admin")` enforces minimum rank (`owner > admin > member > viewer`). API key routes must explicitly check `"write" in ctx.scopes` for mutating operations. Promoting and rolling back need the separate `promote` scope (neither `write` nor `admin` implies it); a key may carry `allowed_prompt_ids` to limit it to specific prompts, and a prompt outside the org or the allowlist is a 404 (`services/promotion.py`). A restricted key is refused (403) on org-wide routes via the `get_unrestricted_context` dependency (use it, not `get_any_context`, for any new SDK route that exposes data beyond a single prompt it was allowed to read).

Two Supabase client helpers in `auth/dependencies.py`:
- `_service_client()` — service role, bypasses RLS. Used in all backend reads/writes.
- `_user_client(jwt_token)` — user-scoped, enforces RLS. Used for RPCs that must run as the user. The RPC functions live in the `api` schema, so call them as `client.schema("api").rpc(...)`; omitting `.schema("api")` fails with function-not-found (this once silently broke API key revocation).

### Prompt storage (Vault)

`prompt_versions.user_prompt_template` is **null** — all template text is AES-256 encrypted in `vault.secrets`. Always read through:
- `private.prompt_versions_with_template` view (decrypts transparently)
- `private.create_prompt_version_with_vault(...)` RPC for writes

Never read `prompt_versions.user_prompt_template` directly.

### Async job pipeline

Comparisons with >4 invocations run async. Producers call `enqueue(name, **payload)` in `app/queue.py`; `QUEUE_BACKEND` picks the transport: `vercel` (production: Vercel Queues, topic `lexio-jobs`, consumed by `app/queue_consumer.py`), `arq` (Redis worker, legacy default) or `inline` (in-process, dev/tests).

```
POST /sdk/comparisons  →  insert comparisons row (pending)  →  enqueue run_comparison
run_comparison job     →  invoke models in loop, write comparison_results
                       →  enqueue score_outputs per result
score_outputs job      →  LLM-as-judge via Vercel AI Gateway, update composite_score
```

`score_outputs` only runs when the comparison was created with `eval_criteria`; the SDKs expose that as the optional `eval_criteria` / `evalCriteria` argument. `deliver_webhook` is enqueued by promotions and rollbacks (event `prompt.stable.updated`): signed with a timestamp, SSRF-guarded (`services/url_guard.py`), no redirects, retried by the queue consumer.

Delivery is at-least-once, so jobs must be idempotent (`run_comparison` claims the comparison with a conditional `pending → running` update, resumes on redelivery, and reconciles unique-constraint conflicts). The judge uses the `GROQ_*` settings on purpose: `GROQ_BASE_URL=https://ai-gateway.vercel.sh`, `GROQ_JUDGE_MODEL=mistral/mistral-nemo`, `GROQ_API_KEY` = an AI Gateway key with a monthly spend cap.

Scheduled jobs are driven by Supabase `pg_cron` + `pg_net`, which call `GET /internal/cron/{refresh_model_configs,send_notification}` with a bearer secret read from the Vault secret `lexio_cron_secret`. The internal routes (`app/routes/internal.py`) accept `INTERNAL_JOB_SECRET` or `CRON_SECRET` and return 503 if neither is set. Vercel Hobby only allows daily crons, which is why Vercel crons are not used. A daily (03:15 UTC) pg_cron job `lexio-retention-purge` calls the SQL function `private.purge_expired_outputs()` directly (no HTTP route), blanking `comparison_results.output_text` older than each org's `retention_days`.

DB trigger `comparison_result_notify` fires on each `comparison_results` INSERT → Supabase Realtime broadcast → frontend updates live.

Comparison status values (check constraint): `pending → running → complete | failed`. Not `completed`. `completed_at` is set when a comparison reaches `complete` or `failed`.

The in-code judge defaults (`GROQ_JUDGE_MODEL=openai/gpt-oss-20b`, `GROQ_BASE_URL=https://api.groq.com/openai`) apply only when those env vars are unset; production overrides them with the AI Gateway values above.

### Database schema

All application tables are in the `private` schema. Read-only RLS-scoped views are in the `api` schema (prefixed `my_`). The frontend reads directly from `api.*` views via Supabase JS client; the backend uses `_service_client().schema("private")`.

**Tenant isolation rules (the `private` schema is exposed through the REST API for the backend, so these matter):**
- Never grant `anon` or `authenticated` anything on `private` tables, views or sequences. Default privileges already withhold it from new objects; do not undo that. Client reads go through `api.my_*` views, which must filter on the JWT's `organisation_id` and must not expose secrets (key hashes, signing secrets, vault ids).
- A new `SECURITY DEFINER` function must either check the caller's organisation itself (`private.current_org_id()`) or be callable only by `service_role`: `REVOKE ALL ON FUNCTION … FROM PUBLIC, anon, authenticated; GRANT EXECUTE … TO service_role;`. Postgres grants EXECUTE to PUBLIC by default, so an unrevoked definer function is callable by anyone with the public project key.
- Every new table needs row level security enabled. Do not make `prompt_versions_with_template` `security_invoker` (only its owner can read the Vault).
- Every object must come from a migration. `public.promote_prompt_version_atomic` existed in production without one, which is how it escaped review.
- Re-verify with the queries in `docs/operations.md` ("Checking client access to the private schema") after any change to grants. Do not use `information_schema.role_table_grants` for this: it only shows grants visible to the connecting role and reported "no grants" for access that existed. Use `has_table_privilege` / `has_function_privilege`.

Key tables: `organisations`, `users`, `api_keys` (also holds BYOK provider-key pointers, rows named `__byok__<provider>`), `prompts`, `prompt_versions`, `comparisons`, `comparison_results`, `token_usage`, `model_configurations`, `prompt_suggestions`, `test_runs`, `webhooks`, `sdk_invocations`, `api_request_log` (one row per request/job keyed by `request_id`, 30-day retention; `GET /sdk/trace/{request_id}`; the API usage page reads it through `private.usage_summary` via `GET /dashboard/usage`, counting only rows whose org was set from a verified credential, never from a key prefix), `promotion_events` (immutable promote/rollback history), `idempotency_keys` (24 h `Idempotency-Key` replay store), and two audit tables: `audit_log` (written by `api.*` functions) and `audit_events` (written by `record_audit_event` in the backend; the Audit Log page merges both). Full list and views: `docs/architecture.md`.

### SDK endpoints

All SDK routes live under `/sdk/` prefix:

| SDK method | Endpoint |
|---|---|
| `getPrompt(slug, { variables, tag, version })` / `get_prompt(slug, *, tag, version, variables)` | `GET /sdk/prompts?slug=&label=` (`tag` is an alias of `label`; `version` selects a version number; default is the stable version) |
| `listPrompts()` | `GET /sdk/prompts` |
| `submitComparison(versionId, vars, modelIds, evalCriteria?)` | `POST /sdk/comparisons` |
| `getResult(id)` / `waitForResult(id)` | `GET /sdk/comparisons/{id}/result` (takes a comparison id) |
| `listComparisons()` | `GET /sdk/comparisons` |
| `getQuotaStatus()` | `GET /sdk/quotas` |
| `runTests()` | `POST /sdk/tests` (known issue: results are not returned correctly) |
| `promote(slug, { version, expectCurrentVersion?, dryRun?, idempotencyKey? })` / `promote(slug, *, version, expect_current_version, dry_run, idempotency_key)` | `POST /sdk/prompts/{id or slug}/promote` (needs the `promote` scope; also `lexio promote`) |
| `rollback(slug, { toVersion?, ... })` / `rollback(slug, *, to_version, ...)` | `POST /sdk/prompts/{id or slug}/rollback` |
| `listPromotions(slug)` / `list_promotions(slug)` | `GET /sdk/prompts/{id or slug}/promotions` |

The SDKs do not wrap the prompt create/edit/delete endpoints (`POST/PATCH/DELETE /sdk/prompts…`); those are REST-only. CI usage of promote/rollback: `docs/ci-promotion.md`.

Response shapes use `{ data: [...] }` for list endpoints. Single-prompt fetch returns `{ prompt_id, slug, version_id, version_number, label, template, variable_schema }`.

### Deployment

Everything deploys from GitHub Actions `deploy-production.yml` on push to `main`: pre-deploy checks → Supabase migrations → edge functions → email templates → smoke test → frontend and backend to Vercel. Before migrating it runs backend `pytest` and frontend `tsc --noEmit`; destructive migrations need the manual `APPLY-DESTRUCTIVE` dispatch (`docs/operations.md`). Do not deploy by hand unless the pipeline is broken. The stack runs on the Vercel **Hobby** plan on purpose (cost is the priority): 300 s function limit, no sub-daily Vercel crons.

- **Frontend**: Vercel project `lexio` (`lexio.studio`), deployed from `frontend/` (`cd frontend && vercel --prod` if by hand). The `.vercel/project.json` at the repo root is stale; always run from `frontend/`.
- **Backend**: Vercel project `lexio-backend` (Root Directory `backend/`, region `dub1`, `api.lexio.studio`). The FastAPI app is auto-detected from `app/main.py`; a second function, `_py_subscribers/app-queue__consumer`, is the Vercel Queues consumer (declared in `backend/pyproject.toml`). Avoid a package or directory named `public` under `backend/` — Vercel drops it from the bundle. By hand: `cd backend && vercel deploy --prod`. The Oracle VM is retired; `backend/deploy/` is historical.
- **Environment variables** live in Vercel (sensitive where secret), never in the repo. Production: Supabase keys/URLs, `INTERNAL_JOB_SECRET`, `QUEUE_BACKEND=vercel`, `SMTP_PASSWORD` (Resend), the `GROQ_*` gateway settings, and the Upstash variables (prefixed `REDIS_HOST_`; the app falls back to them when `REDIS_URL` is unset). New variables apply only to new deployments, so redeploy after changing one.
- **Email**: Resend (free plan) from `notifications@lexio.studio`; DNS is at Squarespace (DKIM TXT `resend._domainkey`, CNAMEs `send` and `rsend`). Supabase Auth uses the same Resend account as custom SMTP, which is required to push the repo's email templates.
- **Supabase migrations**: schema changes go through a PR → merge → the pipeline's `supabase db push` (never directly against the remote project). The Supabase CLI needs `--yes` for any hosted change. Read-only checks are fine: `supabase db query --remote --read-only "<sql>"`. If the pipeline reports remote migration versions missing locally, repair the list in `deploy-production.yml` (see `docs/migrations-archive/`).
- **Secrets rotation**: `.github/workflows/rotate-secrets.yml` (weekly, rotates `INTERNAL_JOB_SECRET` with an overlap; opens issues when manual secrets age out) and `revoke-secrets.yml` (manual dispatch = approval). See `ops/README.md`. `VERCEL_TOKEN` is created by hand and expires after a year (last set 2026-11-27).
- **Health check**: `curl https://api.lexio.studio/health` → `{"status":"ok"}`
- **Frontend health check**: after `vercel --prod`, `deploy-production.yml` polls `https://lexio.studio/login` (must contain `Lexio`) and `/privacy` for HTTP 200 (12 x 10s) and fails the job otherwise; it does not trigger rollback.

## Workflow

1. **Implementation**: Delegate code changes to subagents — never write code directly. Spawn agents with full context (file paths, line numbers, exact behaviour expected). Handle analysis, documentation, and deployment tasks directly without spawning agents.
2. **Validation**: After agents complete, run tests and verify the implementation before proceeding. Review agent changes for correctness before accepting.
3. **Branch**: Create a new branch per feature/fix (`git checkout -b <name>`). Never reuse branches across PRs.
4. **Commit & PR**: Once validated, commit and push, then raise a PR. Codex reviews automatically when a PR is opened (`--reviewer Codex` is rejected by GitHub, so omit it); comment `@codex review` to re-trigger.
5. **Review check**: Wait 5 minutes after the PR is raised, then check for review comments (`gh pr view <n> --comments` + `gh api repos/.../pulls/<n>/comments`). Use GraphQL for resolved status.
6. **Address comments**: Analyse each review comment. For valid findings, spawn agents to make the changes. Push the fixes and reply to the PR with a summary of what was addressed and why.
7. **Merge & cleanup**: Once the reviewer marks comments as resolved, merge the PR (`gh pr merge <n> --merge`) then delete the branch (`git push origin --delete <branch>`).
8. **Build**: Merging to `main` triggers `deploy-production.yml`, which deploys both the frontend and the backend to Vercel. Watch the run (`gh run watch`) and confirm every job passes; it also applies pending migrations to production.

## Known constraints

- BYOK inline keys are never forwarded to async jobs; the API rejects them with HTTP 400 on async runs (`POST /sdk/tests` when async and the key matches a requested model's provider; `POST /sdk/comparisons` whenever `byok_keys` is present). Only registered vault keys work for async runs
- Billing/subscription UI is intentionally disabled (Day 2 feature)
- SDKs published at 1.1.0: `@kenlexio/sdk` on npm, `lexio-sdk` on PyPI, released by `sdk-publish.yml` (steps in `docs/operations.md`). npm trusted publishing still has to be configured for the next release, and the npm package has no provenance because the repo is private
- Backend test coverage ~77% (target 80%); `deploy-production.yml` runs the backend suite and frontend type-check before migrating; `pr.yml` has the same checks plus lint, but the `PR Checks` workflow is currently disabled in repository settings
- The Playwright smoke test (`frontend/e2e/lexio-smoke.spec.ts`) is run by hand; there is no Playwright config, and the PR workflow's E2E step runs `npx playwright test` from the repo root
- Webhooks fire only for promotions/rollbacks, product emails are produced only by the daily health check, and the SDK `runTests` flow is broken: full list in `docs/known-limitations.md`

## Documentation

Keep these current when behaviour changes (delete a doc rather than let it go stale):

- `README.md`: product, REST API, SDK quick start
- `docs/architecture.md`: how the system works; `docs/operations.md`: deploys, SDK releases, auth config, monitoring, troubleshooting; `docs/known-limitations.md`: current gaps
- `sdk/README.md`, `sdk/python/README.md`, `frontend/CLAUDE.md`: reference docs for the SDKs and the frontend
