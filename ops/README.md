# Secret rotation

No paid services: GitHub Actions (free), Vercel Hobby, Supabase. No required-reviewer
environments are used; the manual revoke workflow is the approval step.

## What rotates automatically
`INTERNAL_JOB_SECRET` (every 90 days, weekly check). It lives in two places that must match:
Vercel env `INTERNAL_JOB_SECRET` (backend `lexio-backend`) and Supabase Vault `lexio_cron_secret`
(read by pg_cron). Policy lives in `secrets.yaml` (no values).

## Overlap + manual revoke
1. Rotate Secrets (weekly, or Actions > Rotate Secrets > Run workflow): reads the old value from
   Vault, sets Vercel `CRON_SECRET`=old and `INTERNAL_JOB_SECRET`=new (the backend accepts both),
   redeploys, checks new and old both return 200, updates Vault, checks the pg_cron path through
   `net.http_get`, and uploads `rotation-state.json` (non-secret, 30 days).
2. Check the result table in the run log, note the run id.
3. Actions > Revoke Secrets > Run workflow > `run_id` = that run. Running it IS the approval (write
   access required). It deletes the temporary `CRON_SECRET`, redeploys and verifies the new value
   (the old value no longer exists anywhere, so a random token is used to confirm 403).
A "Secret revoke pending" issue opens if `CRON_SECRET` lingers more than 7 days.

## Age alerts (manual secrets, never rotated by the script)
`secrets.yaml` lists them with a limit; an issue "Secret rotation due: <name>" opens when over it.
Vercel-hosted ones (SMTP_PASSWORD, GROQ_API_KEY, SUPABASE_SERVICE_ROLE_KEY) use the env var
`updatedAt`. GitHub-hosted ones (VERCEL_TOKEN, SUPABASE_ACCESS_TOKEN) use `ops/secret-dates.yaml`:
after rotating one, edit its `last_rotated: YYYY-MM-DD` and commit. SUPABASE_SERVICE_ROLE_KEY is
alert-only until an `sb_secret_` key is verified to work with supabase-py.

## Required configuration
Secrets: `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `SUPABASE_ACCESS_TOKEN`.
Variables: `VERCEL_BACKEND_PROJECT_ID`, `SUPABASE_PRODUCTION_PROJECT_ID`.
(`GITHUB_TOKEN` handles issues and artifacts.)

Vault, `net.*` and `cron.*` reads must not use `supabase db query --read-only`: that role gets `permission denied` on `vault.decrypted_secrets`, so the script uses `--yes` (runs as `postgres`) for them.

## Dry run
Actions > Rotate Secrets > `dry_run` = true, or locally with no credentials:
`ops/rotate-secrets.sh --dry-run [--only INTERNAL_JOB_SECRET] [--phase revoke]` (no external calls).

## Rollback
The old value stays valid until revoke (it is `CRON_SECRET`). If a run fails, nothing is deleted and
the old value works; fix and re-run. To undo after a successful rotate but before revoke, set Vault
back to the old value only if you still hold it; otherwise re-run rotation.

## No longer used (already removed)
The environments `secrets-admin` / `secrets-revoke`, `SECRETS_ADMIN_PAT`, OCI Vault / `OCI_*` and the VM SSH secret
`VM_SSH_PRIVATE_KEY` no longer exist (verified 2026-11-28). The GitHub environments that do exist are `prod` and `pypi`; none has required reviewers. (A leftover `prod-destructive` environment is unused and can be deleted.)

## Temporary publish credentials
`NPM_TOKEN` is not a standing secret. It was added once to publish the re-created `@kenlexio/sdk` and then deleted;
`sdk-publish.yml` uses it only if present and otherwise relies on npm trusted publishing. If you add one again, use a
granular token limited to `@kenlexio` with a short expiry, and delete the secret and revoke the token afterwards.
See `docs/operations.md` (Releasing the SDKs).
