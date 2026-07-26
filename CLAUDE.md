# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repo layout

```
backend/       FastAPI monolith (Python 3.12+) — serves api.lexio.studio
frontend/      Next.js 16 App Router (React 19, Tailwind CSS 4, shadcn/ui)
sdk/           TypeScript SDK (tsup) + sdk/python/ Python SDK
supabase/      Migrations, Edge Functions (Deno), email templates, config
docs/          Architecture docs and pending changes
evaluator/     Self-hosted Ollama setup for LLM-as-judge
```

## Commands

### Backend

```bash
cd backend
pip install -e ".[dev]"
uvicorn app.main:app --reload          # API on :8000
python -m arq app.jobs.worker_settings.WorkerSettings  # ARQ worker
pytest                                  # full suite with coverage
pytest tests/test_auth.py              # single file
pytest -k "test_health"                # single test
```

Requires `.env` with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET`, `REDIS_URL`.

### Frontend

```bash
cd frontend
npm run dev        # :3000 with Turbopack
npm run build
npm run lint
npx tsc --noEmit   # type-check
npx playwright test e2e/lexio-smoke.spec.ts  # smoke test (not yet in CI)
```

Requires `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_LEXIO_API_URL`.

### TypeScript SDK

```bash
cd sdk/typescript
npm run build       # tsup → dist/
npm run typecheck
npm test            # jest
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
                                       →  ARQ/Redis (async jobs)
```

The frontend calls the Python backend directly — not Supabase Edge Functions. `lib/api.ts → callFunction(name, body, method)` prepends `NEXT_PUBLIC_LEXIO_API_URL` and forwards the Supabase session JWT as `Authorization: Bearer`.

### Auth model

Two auth paths share `get_any_context` dependency:
- **User (JWT)**: Supabase session token → `verify_jwt()` → `UserContext{user_id, org_id, role, jwt_token}`
- **API key**: `x-api-key: lx_...` header → SHA-256 hash lookup in `private.api_keys` → `ApiKeyContext{org_id, api_key_id, scopes}`

`get_user_context` requires JWT only. `require_role("admin")` enforces minimum rank (`owner > admin > member > viewer`). API key routes must explicitly check `"write" in ctx.scopes` for mutating operations.

Two Supabase client helpers in `auth/dependencies.py`:
- `_service_client()` — service role, bypasses RLS. Used in all backend reads/writes.
- `_user_client(jwt_token)` — user-scoped, enforces RLS. Used for RPCs that must run as the user.

### Prompt storage (Vault)

`prompt_versions.user_prompt_template` is **null** — all template text is AES-256 encrypted in `vault.secrets`. Always read through:
- `private.prompt_versions_with_template` view (decrypts transparently)
- `private.create_prompt_version_with_vault(...)` RPC for writes

Never read `prompt_versions.user_prompt_template` directly.

### Async job pipeline

Comparisons with >4 invocations run async via ARQ:

```
POST /sdk/comparisons  →  insert comparisons row (pending)  →  enqueue run_comparison
run_comparison job     →  invoke models in loop, write comparison_results
                       →  enqueue score_outputs per result
score_outputs job      →  Ollama/OpenRouter LLM-as-judge, update composite_score
                       →  enqueue deliver_webhook
```

DB trigger `comparison_result_notify` fires on each `comparison_results` INSERT → Supabase Realtime broadcast → frontend updates live.

Comparison status values (check constraint): `pending → running → complete | failed`. Not `completed`.

### Database schema

All application tables are in the `private` schema. Read-only RLS-scoped views are in the `api` schema (prefixed `my_`). The frontend reads directly from `api.*` views via Supabase JS client; the backend uses `_service_client().schema("private")`.

Key tables: `organisations`, `users`, `api_keys`, `prompts`, `prompt_versions`, `comparisons`, `comparison_results`, `token_usage`, `model_configurations`, `prompt_suggestions`, `test_runs`, `webhooks`.

### SDK endpoints

All SDK routes live under `/sdk/` prefix:

| SDK method | Endpoint |
|---|---|
| `getPrompt(slug, vars, label)` | `GET /sdk/prompts?slug=&label=` |
| `listPrompts()` | `GET /sdk/prompts` |
| `submitComparison()` | `POST /sdk/comparisons` |
| `listComparisons()` | `GET /sdk/comparisons` |
| `getQuotaStatus()` | `GET /sdk/quotas` |

Response shapes use `{ data: [...] }` for list endpoints. Single-prompt fetch returns `{ prompt_id, slug, version_id, version_number, label, template, variable_schema }`.

### Deployment

- **Frontend**: Vercel — deploy from `frontend/` directory (`cd frontend && vercel --prod`). The `.vercel/project.json` at the repo root is stale; always run from `frontend/`.
- **Backend**: Oracle VM `ubuntu@79.72.81.249` (OCI uk-london-1). Nginx → Docker (FastAPI :8000 + Redis). Secrets pulled from OCI Vault (`Alexia`) at boot via instance principal — never stored in `.env` in the repo.
  ```bash
  # Deploy backend from local machine
  rsync -az --exclude='__pycache__' --exclude='*.pyc' --exclude='.env' --exclude='tests/' \
    backend/ ubuntu@79.72.81.249:/home/ubuntu/lexio-backend/
  ssh ubuntu@79.72.81.249 "bash /home/ubuntu/lexio-backend/fetch-secrets.sh && \
    sudo docker compose -f /home/ubuntu/lexio-backend/docker-compose.yml up -d --build"
  ```
  GitHub Actions `deploy-production.yml` automates this on push to `main`.
- **Supabase migrations**: apply via MCP (`mcp__plugin_supabase_supabase__apply_migration`, project `onrhakwmnrvaushraxfv`) or `supabase db push` before backend deploy.
- **Health check**: `curl https://api.lexio.studio/health` → `{"status":"ok"}`

## Workflow

1. **Implementation**: Delegate code changes to subagents — never write code directly. Spawn agents with full context (file paths, line numbers, exact behaviour expected). Handle analysis, documentation, and deployment tasks directly without spawning agents.
2. **Validation**: After agents complete, run tests and verify the implementation before proceeding. Review agent changes for correctness before accepting.
3. **Branch**: Create a new branch per feature/fix (`git checkout -b <name>`). Never reuse branches across PRs.
4. **Commit & PR**: Once validated, commit and push, then raise a PR with `--reviewer Codex` to request a Codex review.
5. **Review check**: Wait 5 minutes after the PR is raised, then check for review comments (`gh pr view <n> --comments` + `gh api repos/.../pulls/<n>/comments`). Use GraphQL for resolved status.
6. **Address comments**: Analyse each review comment. For valid findings, spawn agents to make the changes. Push the fixes and reply to the PR with a summary of what was addressed and why.
7. **Merge & cleanup**: Once the reviewer marks comments as resolved, merge the PR (`gh pr merge <n> --merge`) then delete the branch (`git push origin --delete <branch>`).
8. **Build**: After merging to `main`, trigger the build/deploy process — rsync + Docker rebuild on the Oracle VM for backend, `cd frontend && vercel --prod` for frontend.

## Known constraints

- BYOK inline keys are not forwarded to async ARQ jobs — only registered vault keys work for async runs
- Billing/subscription UI is intentionally disabled (Day 2 feature)
- SDKs published: `@kenlexio/sdk` on npm, `lexio-sdk` on PyPI (OIDC trusted publishing via `sdk-publish.yml`)
- Backend test coverage ~51% (target 80%)
- E2E Playwright tests exist but are not wired to CI
