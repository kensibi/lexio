# Known limitations

Current as of 2026-11-28. This replaces `pending_changes.md` and `free-tier-ui-mode.md`. Each item says how it was established; "code reading" means it was derived from the source and not exercised against production.

## Product and API

- **SDK `run_tests` / `runTests` / `getResult` do not return usable results** (code reading). The synchronous `POST /sdk/tests` response nests results under `comparisons[].results`, but both SDKs read a top-level `results` list, so it comes back empty. The asynchronous path returns a *test-run id*, while the SDK polls `GET /sdk/comparisons/{id}/result`, which only knows comparison ids (the matching endpoint `GET /sdk/tests/{run_id}` is not called by the SDK). The supported path is `submit_comparison` + `wait_for_result(comparison_id)`, which was verified end to end.
- **The SDKs do not expose the prompt version id.** `PromptResult` has no `version_id`, but `submit_comparison` needs one. Get it from `GET /sdk/prompts?slug=` over REST.
- **Webhooks are never delivered** (code reading). The dashboard API can create and delete webhooks and a `deliver_webhook` job exists, but nothing enqueues it.
- **Product emails are not produced.** The only live producer of `notifications` rows is the daily `health-check` Edge Function, which emails a report to a fixed operator address. The registration and evaluation-result emails came from retired Edge Functions; the `send_notification` cron runs every minute but normally has nothing to send.
- **Rate limits shown in the UI are not the enforced limits.** The Usage page's per-plan figures (for example 10 requests/min, 200/day, 5 comparisons/day on free) are hard-coded in the frontend. The backend enforces 60 requests/min per credential (Redis, fails open) and reports a monthly token limit of 500,000; daily request and comparison caps are not enforced.
- **Only providers with a saveable key can run.** Keys can be registered for Anthropic, OpenAI, Google, Groq and DeepSeek. Configured models exist for Anthropic (`claude-haiku-4-5-20251001`), DeepSeek and Groq (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`). The OpenRouter models in `model_configurations` cannot run (OpenRouter is not a supported key provider), there are no OpenAI or Google models, and the self-hosted `phi35-eval-v1` has no endpoint. Groq retired its Llama 3.x, Mixtral and Gemma 2 models; those rows are inactive.
- **Inline BYOK keys are not forwarded to queued runs.** Keys passed to the SDK client work for synchronous calls only; asynchronous runs use keys saved in the dashboard.
- **`organisations.raw_output_storage_enabled` is ignored.** Honouring it needs a design change because scoring reads the stored output text.
- **Retention covers raw output text only.** The nightly purge blanks `comparison_results.output_text` after `retention_days` (default 90). It does not touch prompts, versions, scores, usage or audit logs. There is no UI for changing `retention_days`.
- **Billing is intentionally disabled** (free plan only). Pro/Team show as "Paused / Not selectable" on the billing page, and upgrade and Stripe portal entry points are removed from the UI. The backend only exposes `GET /dashboard/billing/entitlement`; there is no billing-portal route. All other UI surfaces (API keys, provider keys, team, comparisons, usage) are fully available.
- **Request ids are not propagated on the legacy `arq` queue backend.** Only the Vercel queue envelope carries `request_id`, so jobs run through Redis/ARQ (local use) do not appear under the originating id in `api_request_log`.
- **A late failure can overwrite a completed comparison.** The exception path of `run_comparison` sets `failed` without the "never downgrade a completed comparison" guard used on the normal path.

## Authentication

- **Google sign-in shows the Supabase host name, not "Lexio".** The consent screen is published (any Google account can sign in) but its branding is not verified, and Google says branding is not shown to users. Verification needs `lexio.studio` ownership proven in Google Search Console and removal of the authorized domains that belong to another app. The OAuth client lives in the Google Cloud project `gameday-488520` ("Ryvr"), which also holds that other app's consent-screen settings.
- **The `app.lexio.studio` Supabase custom domain is inactive.** Its DNS record still exists but TLS fails. The frontend must use the project URL `https://onrhakwmnrvaushraxfv.supabase.co` for `NEXT_PUBLIC_SUPABASE_URL`.
- **Sign-up depends on a unique email.** `private.users.email` is unique and the sign-up trigger inserts into it, so a stale `private.users` row (for example after deleting an auth user by hand) blocks that email from signing up with "Database error saving new user". Delete the matching `private.users`/organisation rows through a migration.

## Delivery and tooling

- **The destructive-migration approval gate does not gate.** The `prod-destructive` GitHub environment has no required reviewers, so "Approve Destructive Migration" passes automatically. Add a required reviewer under Settings → Environments to make it a real approval.
- **Next SDK release needs npm publishing set up.** `@kenlexio/sdk` was re-created and published with a one-time token (since deleted). npm trusted publishing is not configured yet (owner `kensibi` in lowercase, repo `lexio`, workflow `sdk-publish.yml`, no environment). npm may also hold token publishes in "Staged Packages" for manual approval. The package has no provenance because the source repository is private (npm rejects provenance for private repos).
- **The npm package is ESM only** (`import`, not `require`), Node ≥ 18.
- **Tests in CI.** Backend `pytest` (147 tests) is not run by any workflow. The PR workflow runs a frontend build, a migration safety check against a local Supabase, Edge Function lint/type-check and an E2E step that runs `npx playwright test` from the repo root, where no Playwright config exists.
- **Stale configuration.** `supabase/config.toml` still declares Edge Functions that no longer exist (`run-tests`, `check-quotas`, `sdk-fetch-prompt`, `sdk-get-result`, `submit-comparison`, `score-outputs`, `run-comparison`). The `/provisioning` page is a leftover stub that always reports a timeout and is not linked from anywhere. `evaluator/` holds only Bruno API request collections.
- **Duplicate secrets.** The four Supabase/Vercel secrets exist both at repository level and in the `prod` environment.
- **Vercel Git deployments are disabled** on purpose (root `vercel.json`), so there are no PR preview deployments; the GitHub pipeline is the only deploy path. The Vercel project's Root Directory must stay `.` because the pipeline deploys from `frontend/`.
