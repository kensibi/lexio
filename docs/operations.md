# Operations runbook

Current as of 2026-11-28. Architecture is in [`architecture.md`](architecture.md); open issues are in [`known-limitations.md`](known-limitations.md).

## Environments and accounts

| Thing | Where |
|---|---|
| Frontend | Vercel project `lexio` → https://lexio.studio |
| Backend | Vercel project `lexio-backend` (Root Directory `backend/`, region `dub1`) → https://api.lexio.studio |
| Database, Auth, Vault, cron | Supabase project `onrhakwmnrvaushraxfv` (single production environment) |
| Email | Resend (domain `lexio.studio`, sender `notifications@lexio.studio`); Supabase Auth uses the same account as custom SMTP |
| Redis | Upstash through the Vercel marketplace (`REDIS_HOST_*` variables) |
| DNS | Squarespace: `lexio.studio` and `www` / `api` point to Vercel; Resend records (`resend._domainkey`, `send`, `rsend`); `app` is a dead Supabase custom domain. See [`dns-configuration.md`](dns-configuration.md) |
| Sign-in providers | GitHub OAuth app and a Google OAuth client, both with callback `https://onrhakwmnrvaushraxfv.supabase.co/auth/v1/callback`, configured under Supabase → Authentication → Providers |
| Package registries | npm `@kenlexio/sdk`, PyPI `lexio-sdk` |

## Change workflow

1. Branch per change (`git checkout -b <name>`, or a worktree). Never push to `main`.
2. Open a PR. Codex reviews automatically on open; comment `@codex review` to re-run. Fix valid findings.
3. Merge with a merge commit (`gh pr merge <n> --merge`) and delete the branch. `reject-direct-main-push.yml` fails any push to `main` that is not a merged PR.
4. The merge triggers the production pipeline. Watch it (`gh run watch`) and confirm every job passed.

## Production pipeline (`deploy-production.yml`, on push to `main` or manual dispatch)

`checks` (backend `pytest`, frontend `tsc --noEmit`) and `pre-deploy` (checks, destructive-migration gate) → `migrate-production` (`supabase db push`; needs both) → `deploy-functions-production` (Edge Functions) → `deploy-email-templates-production` → `smoke-tests-production` → `deploy-backend` and `deploy-frontend` in parallel, each followed by a health check (`https://api.lexio.studio/health`; `https://lexio.studio/login` containing "Lexio" plus `/privacy`). If smoke tests fail, `rollback-on-failure` redeploys the previous Edge Functions (it does not roll back migrations, the backend or the frontend).

- **Migrations:** schema and data changes ship only as files in `supabase/migrations/` through a PR. Never apply them to the remote project by hand. The Supabase CLI needs `--yes` for any hosted change. Read-only checks are fine: `supabase db query --remote --read-only "<sql>"`. Destructive migrations need a manual approval (next section).
- **Rolling back the apps:** redeploy a previous deployment of the Vercel project (`vercel rollback` or promote it in the dashboard). The old Oracle VM is retired and is not a rollback target.
- **Do not deploy by hand** unless the pipeline is broken. Vercel's Git integration is disabled (root `vercel.json`); if you must deploy manually, run `cd frontend && vercel --prod` or `cd backend && vercel deploy --prod`.
- Vercel environment variables apply to new deployments only: redeploy after changing one. `NEXT_PUBLIC_*` values are inlined into the frontend at build time.

### Destructive migrations

`pre-deploy` runs `.github/scripts/destructive-migrations.sh` (local test: `.github/scripts/test-destructive-migrations.sh`). It only inspects migrations added or modified since the last successful production deploy (the head commit of the last successful `deploy-production.yml` run on `main`; renames count as delete plus add). It flags (case-insensitive, any whitespace) `DROP TABLE/COLUMN/SCHEMA`, any `ALTER TABLE … DROP …` (this deliberately includes dropped constraints, defaults and NOT NULL), `TRUNCATE`, files that are not regular files (symlinks), and the same text inside SQL comments. A path containing a newline fails the check.

- A push run that finds one fails with an error before any migration or deploy.
- To apply it: Actions → Deploy to Production → Run workflow on `main`, and type `APPLY-DESTRUCTIVE` in `confirm_destructive`. The run summary records who approved, the commit and the files.
- Fail-closed: if no previous successful run exists, the base is not usable, or any git command fails, every migration is checked (or the run fails).
- Scope and honesty: this guards against accidents, not a determined collaborator. Anyone with write access can dispatch the workflow, edit the workflow or script in a PR, or deploy by hand. The "approver" is whoever dispatches (possibly the migration's author), recorded as `github.actor` and `github.triggering_actor` in the run summary. Approval covers whatever is pending at dispatch time.
- Detection covers migrations changed since the last successful production deploy. After a database restore or point-in-time recovery, or a manual `supabase migration repair`, migrations re-applied by `db push` are not re-checked (a follow-up will compare against the remote migration state).
- If an approved deploy fails in a later job, the base does not move, so the next push flags the same (already applied) migration again and needs another `APPLY-DESTRUCTIVE` run.
- The old `approve-destructive` job and `prod-destructive` environment are unused; the environment can be deleted in repo settings.

Other workflows: `pr.yml` (PR checks), `deploy-staging.yml` (push to `develop`), `rotate-secrets.yml` and `revoke-secrets.yml` (see [`../ops/README.md`](../ops/README.md)), `sdk-publish.yml` (below).

## Releasing the SDKs

Both packages share a version number (currently 1.1.0).

1. Bump the version in `sdk/python/pyproject.toml`, `sdk/python/lexio/client.py` (`SDK_VERSION`), `sdk/typescript/package.json`, `sdk/typescript/package-lock.json` (the top two `version` fields) and `sdk/typescript/src/client.ts` (the `X-Lexio-SDK-Version` header).
2. Merge the PR. A push touching `sdk/**` runs `sdk-publish.yml` (it can also be started manually: Actions → Publish SDKs → Run workflow). Each package publishes only if its local version is higher than the registry's, then `create-release` makes the GitHub release `sdk-ts-<version>`.
3. **npm:** publishing uses npm trusted publishing (OIDC) unless an `NPM_TOKEN` repository secret exists, in which case the token is used. Trusted publishing must be configured on the package (owner `kensibi` in lowercase, repo `lexio`, workflow `sdk-publish.yml`, no environment). npm may hold the upload in **Settings → Staged Packages** until you approve it with your one-time code. Provenance is not used because the source repository is private.
4. **PyPI:** trusted publisher for `lexio-sdk` with the GitHub environment `pypi`.
5. Verify: `npm view @kenlexio/sdk versions dist-tags`, `pip index versions lexio-sdk`, and an install smoke test from the registry (`npm install @kenlexio/sdk` then `import('@kenlexio/sdk')`).

If one package publishes and the other fails, re-run the failed job; a package that is already published is skipped. If you unpublish a version on npm, the name is blocked briefly and the version number can never be reused.

## Authentication configuration

- **Supabase → Authentication → Providers:** Email, GitHub and Google enabled. Google needs the client ID and secret; the Google client lives in Google Cloud project `gameday-488520` and its consent screen is "In production".
- **Supabase → Authentication → URL Configuration:** the redirect allow-list must include `https://lexio.studio/**` (OAuth `redirectTo` is `https://lexio.studio/callback`).
- **Frontend:** `NEXT_PUBLIC_SUPABASE_URL` must be the project URL (`https://onrhakwmnrvaushraxfv.supabase.co`), not a custom domain.
- If the OAuth provider returns to the app and fails, check Supabase → Logs → Auth, and the Postgres log for the sign-up trigger.

## Monitoring

```sql
-- scheduled jobs and their last results (run in the Supabase SQL editor)
select j.jobname, d.status, d.return_message, d.start_time
from cron.job_run_details d join cron.job j using (jobid)
order by d.start_time desc limit 20;

-- HTTP result of the pg_net calls (kept ~6 h); expect 200, 401/403 = secret mismatch, 503 = no secret on Vercel
select id, status_code, error_msg, created from net._http_response order by created desc limit 20;
```

- `lexio-retention-purge` runs at 03:15 UTC; its audit rows appear on the Audit Log page as `retention.purge`.
- `lexio-idempotency-purge` runs hourly (minute 45) and deletes `idempotency_keys` rows older than 24 hours.
- `lexio-request-log-purge` runs hourly (minute 30) and deletes `api_request_log` rows older than 30 days, in batches of 20,000 (up to 25 per run).
- API usage: the **API usage** page (sidebar, Insights) shows the organisation's own calls, successes and failures for up to 30 days. A customer's complaint "my calls fail but I see nothing" usually means the key is wrong or revoked, which cannot be attributed to them; look the request up by id with `GET /sdk/trace/{request_id}` or in `private.api_request_log`. After changing `private.usage_summary`, rerun `supabase/tests/manual/usage.sql` against the local container.
- Backend logs: Vercel dashboard → project `lexio-backend` → Logs. The queue consumer logs under the function `_py_subscribers/app-queue__consumer`; `vercel logs` from the CLI did not return those lines.
- The daily health check emails a report to the operator address configured in the `health-check` Edge Function.

## Checking client access to the private schema

`private` is reachable through the REST API (for the backend), so confirm the browser roles cannot use it. Run these read-only (`supabase db query --remote=<ref> --read-only "…"`); each should return **no rows**:

```sql
-- 1. Tables/views in private that a signed-in or anonymous caller can touch
select n.nspname||'.'||c.relname as rel
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'private' and c.relkind in ('r','v','m','p','S')
  and (has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
       or has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE'));

-- 2. Functions anyone but the backend (or the user-path helpers) can execute
select p.oid::regprocedure::text as fn
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('private','public') and p.prokind = 'f' and p.prosecdef
  and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  and p.proname not in ('create_prompt_version_with_vault','current_org_id','current_actor_user_id',
                        'validate_comparison_access',          -- the 1-argument public one reads the caller's org from the JWT
                        'handle_new_auth_user','rls_auto_enable'); -- trigger helpers: cannot be called directly

-- 3. Tables in private without row level security
select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'private' and c.relkind = 'r' and not c.relrowsecurity;
```

Anything query 2 lists is a `SECURITY DEFINER` function that bypasses table rules and is callable by `anon` or signed-in users: it must check the caller's organisation itself, otherwise revoke it. Do **not** use `information_schema.role_table_grants` for query 1: it only shows grants visible to the connecting role and reported "no grants" while `has_table_privilege` showed access. After any migration that changes grants, also run `supabase/tests/manual/private_schema_exposure.sql` against a local database prepared like production (see its header).

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Sign-up fails with "Database error saving new user" | A leftover `private.users` row has the same email (the trigger's insert hits the unique index). Remove the stale user and organisation rows with a migration. |
| OAuth redirects to `/login?error=auth_callback_failed` | Provider disabled or misconfigured in Supabase, redirect URL not allow-listed, or the frontend is pointed at a dead custom domain. |
| Comparison result says "Invalid API key — check your provider key" | The provider returned 401. The saved provider key is wrong, expired or revoked (Groq reports `expired_api_key`); save a new one under Settings → Provider Keys. No key saved for that provider gives the same message. |
| Comparison result says "Model invocation failed … 404 Not Found" | The model id no longer exists at the provider (for example Groq's retired Llama models). Deactivate the row in `model_configurations` and add the replacement via a migration. |
| Revoked API key still works | Fixed on 2026-11-28 (PR #93: the revoke RPC is in the `api` schema and must be called with `.schema("api")`). Keys "revoked" before that date were never revoked; revoke them again. |
| Backend call to an `api.*` function returns "function not found" | Missing `.schema("api")` on the Supabase client call. |
| Frontend build fails with "project's URL and API key are required" | `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` not set for the build. |
| npm publish fails with 403 "OIDC permission denied" | The npm trusted-publisher entry does not exactly match owner `kensibi`, repo `lexio`, workflow `sdk-publish.yml`, empty environment. |
| npm publish fails with E422 about provenance | `--provenance` is not allowed for private repositories; the workflow no longer passes it. |
| npm publish succeeds but the version is not installable | It is waiting in npm → Settings → Staged Packages for approval. |
| A customer reports a failed call | Ask for the `X-Request-ID` response header (or send your own `X-Request-ID` when reproducing). `GET /sdk/trace/{request_id}` with the customer's key shows the request, the jobs it queued and its audit events; as the operator, query `private.api_request_log where request_id = '…'` (kept 30 days). Rejected keys appear with `key_prefix` and no org. |
| A queued job seems stuck | Check Vercel Queues (topic `lexio-jobs`) and the consumer function logs; delivery is at-least-once and jobs are idempotent, so a redelivery is safe. |
