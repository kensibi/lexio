# Pending Changes & Known Issues

**Last updated:** 2026-06-15

---

## Critical Bugs

### 1. `run-tests` — 500 / 404 errors (consistently)
- **Symptom:** Every invocation returns HTTP 500 or 404.
- **Status:** Not investigated.

### 2. `sdk-list-comparisons` — 500 errors
- **Symptom:** Consistently returns HTTP 500.
- **Status:** Not investigated.

### 3. `generate-suggestions` — 500 errors
- **Symptom:** Consistently returns HTTP 500.
- **Status:** Not investigated.

### 4. `record-feedback` — 400 errors
- **Symptom:** Consistently returns HTTP 400.
- **Status:** Not investigated.

---

## Missing Implementations

### 5. SDK contract drift (Critical)
- `listPrompts` response uses `prompts` key; both SDKs expect `data` key.
- `latest_version` returned as object; SDKs expect a number.
- Python `check_entitlement` calls `/check-quotas` (internal) instead of `/get-entitlement`.
- See `docs/implementation-gap.md §1` for full details.

### 6. Entitlement not user-callable
- `/check-quotas` requires a QStash signature — users cannot call it from the SDK.
- `/get-entitlement` is the correct public endpoint; SDK needs rewiring.

### 7. Billing timestamp mismatch
- `reconcile-billing` queries `created_at` instead of `recorded_at`.
- Can cause undercounting/overcounting of hourly token usage.

### 8. `api_key_id NOT NULL` constraint blocks session-token flows
- Authenticated API calls using session tokens (not API keys) will fail the NOT NULL constraint on `private.token_usage.api_key_id`.

### 9. Multi-prompt test matrices incomplete
- Test runs that span multiple prompt versions × multiple models are not persisted correctly in the current schema.

### 10. Suggestions / feedback / apply-suggestion flow unbuilt
- `generate-suggestions`, `record-feedback`, `apply-suggestion` edge functions exist but are not wired to any UI or fully implemented.

### 11. Safety / PII / retention controls missing
- PRD requires PII redaction, content safety checks, and data retention enforcement; `cleanup-retention` exists but safety pipeline is absent.

### 13. Subscription / paid plans — Day 2
- Upgrade buttons, Stripe Customer Portal link, and invoice history intentionally removed from `/app/settings/billing`.
- Pro and Team plans display as "Paused / Not selectable" in the plan comparison table.
- Sidebar "Upgrade Plan" CTA removed.
- `create-billing-portal` edge function is deployed but no longer called from the UI.
- **Action when ready:** restore `handleUpgrade` / `handleManageBilling` calls, re-wire the Stripe portal button, restore plan prices and feature lists, add back the sidebar CTA.

### 14. BYOK inline keys not supported on async `run-tests` path
- When `run-tests` falls back to async (>4 invocations), it enqueues to QStash without the `byok_keys` payload. `run-comparison` (QStash consumer) has no mechanism to receive inline keys, so per-call BYOK only works on the sync path.
- **Workaround:** Register provider keys via the dashboard (Settings → Provider Keys) for async runs.
### 17. Use Supabase Vault for BYOK provider keys
- Replace the current encrypted column approach with `supabase_vault` (`vault.secrets`) for storing provider credentials.
- Gives Postgres-native encryption (pgsodium/libsodium), key rotation, and audit logging without custom encrypt/decrypt logic.
- **Action:** Enable Vault extension, migrate existing BYOK rows to `vault.secrets`, update `manage-provider-key` to read/write via vault, remove manual encryption columns.

### 18. End-to-end testing
- No automated E2E coverage of the full user flow (sign up → create prompt → run tests → view results).
- Playwright smoke test exists (`frontend/e2e/lexio-smoke.spec.ts`) but is not wired to CI and currently fails.
- **Action:** Fix smoke test, add it to GitHub Actions on PR, extend to cover BYOK key management and eval pipeline.

### 19. SDK polish to production readiness
- Both Python and TypeScript SDKs need: versioned releases, changelog, full docstrings/JSDoc, input validation with clear error messages, and retry/timeout configuration exposed to callers.
- README examples need to reflect `app.lexio.studio` base URL and current API contracts.
- **Action:** Audit public API surface, write docs, publish `0.1.0` to npm and PyPI once prerequisites in §15 are met.

---

## SOC 1 / SOC 2 Compliance Requirements

> **Context:** An audit-readiness review (2026-06-15) identified the following gaps. Items are ordered by auditor priority — High items will be flagged as findings by any SOC auditor; Medium items are strongly recommended; Low items are documentation/process. SOC 2 Type II is the recommended target over SOC 1 (better fit for a prompt management SaaS).

---

### C-1. Immutable Audit Log Table — `private.audit_log` (HIGH)

**Gap:** There is no append-only record of *who* performed *what* on sensitive tables. Changes to `organisations`, `users`, `api_keys`, `model_configurations`, and `prompt_versions` leave no audit trail beyond the row itself.

**Implementation:**

1. **Migration:** Create `private.audit_log` table:
   ```sql
   CREATE TABLE private.audit_log (
     id            BIGSERIAL PRIMARY KEY,
     recorded_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
     organisation_id UUID REFERENCES private.organisations(id),
     actor_user_id  UUID,          -- NULL if action via API key
     actor_key_id   UUID,          -- NULL if action via session
     action        TEXT NOT NULL,  -- e.g. 'user.role_changed', 'api_key.revoked', 'org.plan_changed'
     table_name    TEXT NOT NULL,
     record_id     TEXT NOT NULL,
     old_values    JSONB,
     new_values    JSONB
   );
   CREATE INDEX ON private.audit_log (organisation_id, recorded_at DESC);
   CREATE INDEX ON private.audit_log (actor_user_id, recorded_at DESC);
   ```
   Table must be insert-only — no UPDATE or DELETE granted to the service role (enforce via a `BEFORE UPDATE OR DELETE` trigger that raises an exception).

2. **Shared helper** `_shared/audit.ts`: `logAuditEvent(client, ctx, action, tableName, recordId, oldValues?, newValues?)` — resolves `organisation_id`, `actor_user_id`, and `actor_key_id` from auth context and inserts a row.

3. **Wire into Edge Functions** (minimum required coverage):
   - `manage-api-key`: log `api_key.created`, `api_key.revoked`
   - `manage-provider-key`: log `byok_key.created`, `byok_key.revoked`
   - `update-user-role`: log `user.role_changed` (old role → new role)
   - `delete-prompt` / `restore-prompt`: log `prompt.deleted`, `prompt.restored`
   - `promote-version`: log `prompt_version.promoted` (label + version)
   - `manage-model-config` (if it exists or when built): log `model_config.updated`
   - Any endpoint that modifies `organisations` (plan, retention settings, safety policy): log `org.settings_changed`

4. **API view:** Expose `api.my_audit_log` (columns: `recorded_at`, `actor_email`, `action`, `table_name`, `record_id`, `new_values`) for dashboard audit page (owner/admin only).

---

### C-2. Service Role Usage Controls & Logging (HIGH)

**Gap:** All 43 Edge Functions use the Supabase service role key, which bypasses RLS entirely. There is no record of which operations used service role access or evidence that every function validates `organisation_id` before DB access.

**Implementation:**

1. **Audit `resolveAuthContext()` call coverage:** Add a CI lint check (deno task or custom script) that asserts every `index.ts` under `supabase/functions/` (excluding `_shared/`) calls `resolveAuthContext()` or `resolveApiKeyContext()` before any `supabase.from(...)` call. Fail the PR check if any function is missing it.

2. **Principle of least privilege for reads:** For read-only Edge Functions (e.g., `sdk-list-prompts`, `sdk-fetch-prompt`, `list-models`), create a dedicated PostgreSQL role with `SELECT`-only on required tables and use a restricted connection string rather than the service role key.

3. **Service role key rotation procedure:** Document (in `docs/runbooks/key-rotation.md`) the procedure for rotating `SUPABASE_SERVICE_ROLE_KEY` across all Deno function deployments with zero downtime.

4. **Secret access list:** Maintain a documented list of which GitHub Actions environments and which humans have access to the service role key. Review and certify quarterly.

---

### C-3. Periodic Access Review Mechanism (HIGH)

**Gap:** No mechanism exists to review and recertify active API keys or user roles within orgs. Stale keys and former-employee access are a common SOC finding.

**Implementation:**

1. **API key staleness cron** (`review-stale-access`): New Edge Function triggered weekly by QStash. Queries `private.api_keys WHERE revoked_at IS NULL AND last_used_at < now() - interval '90 days'` and emails org `owner`(s) a list of keys to review. Requires `private.api_keys.last_used_at TIMESTAMPTZ` column — add via migration, updated by `sdk-fetch-prompt` and `run-comparison`.

2. **User access review prompt:** Same cron emails org owners a list of all `admin`/`member`/`viewer` users with `last_login_at` older than 90 days for recertification.

3. **Dashboard UI:** Add "Access Review" tab to `/app/settings` (owner-only) showing:
   - Active API keys with last-used date and scope
   - Team members with role and last login
   - "Revoke" and "Deactivate" actions inline

4. **Revocation on org member removal:** Ensure `remove-user` Edge Function (or equivalent) cascades to revoke all API keys `WHERE created_by = removed_user_id`.

---

### C-4. Security Monitoring & Alerting (MEDIUM)

**Gap:** Logflare is optional and only covers model validation failures and billing reconciliation mismatches. There is no alerting on authentication failures, anomalous usage, or rate-limit breaches.

**Implementation:**

1. **Auth failure logging:** In `_shared/auth.ts`, when `resolveAuthContext()` returns a 401/403, log to a structured `private.auth_failures` table: `(recorded_at, ip_address, key_prefix, failure_reason, edge_function_name)`. Use header `x-forwarded-for` from Supabase edge.

2. **Logflare / alerting rules** (minimum):
   - Auth failures > 20/minute from a single IP → alert
   - Rate limit breaches (`429` responses) > 50/minute per org → alert
   - Stripe reconciliation `reconciliation_flag = true` rows → alert (already partially present; make non-optional)
   - Billing ledger cron failure (no `billing_hourly_ledger` row written for > 2 hours) → alert

3. **Dependency vulnerability scanning:** Add `npm audit --audit-level=high` to `pr.yml` for the frontend and `deno task check` with a `--check=all` flag for Edge Functions. Fail PR on high/critical CVEs.

4. **Make Logflare required, not optional:** Remove `if (LOGFLARE_URL)` guard; require `LOGFLARE_URL` and `LOGFLARE_SOURCE_TOKEN` in Edge Function env validation at deploy time.

---

### C-5. Incident Response & Disaster Recovery Runbooks (MEDIUM)

**Gap:** No documented procedures exist for security incidents, data breaches, or service outages. This is a required artifact for any SOC audit.

**Implementation:**

1. **`docs/runbooks/incident-response.md`:** Cover at minimum:
   - Incident severity classification (P0–P3)
   - On-call contacts and escalation path
   - Steps for: data breach, billing outage, auth service failure, provider key compromise
   - BYOK key compromise procedure (revoke encrypted key, notify affected org, re-encrypt with new master key version)
   - Communication templates for customer notification

2. **`docs/runbooks/disaster-recovery.md`:** Document:
   - Supabase PITR (Point-in-Time Recovery) capability and tested RTO/RPO (target: RTO < 4h, RPO < 1h)
   - Upstash Redis failure mode (fail-open design already in place — document it)
   - QStash job re-queue procedure if queue is lost
   - Vercel rollback procedure (already in `deploy-production.yml` — document the manual trigger)
   - Steps to verify DB integrity post-recovery

3. **Annual DR test:** Add a GitHub Actions workflow `dr-test.yml` that exercises Supabase PITR restore to a scratch project, runs smoke tests, and reports RTO. Schedule yearly via `workflow_dispatch`.

---

### C-6. Vendor Risk & Sub-processor Register (MEDIUM)

**Gap:** Lexio has no documented vendor risk assessments or sub-processor register. Enterprise customers and SOC auditors will require this.

**Implementation:**

1. **`docs/sub-processors.md`:** List all vendors with: name, role, data processed, hosting region, their compliance certifications (SOC 2, ISO 27001, etc.), DPA status:
   - Supabase (PostgreSQL, Edge Functions, Auth) — US/EU
   - Vercel (Frontend hosting) — US/EU
   - Upstash (Redis, QStash) — US/EU
   - Stripe (Billing) — US/EU
   - Cloudflare (DNS, WAF, TLS) — Global
   - OpenRouter (LLM proxy) — US
   - Anthropic, OpenAI, Google, DeepSeek (model providers, when platform key used) — US

2. **Annual review reminder:** Add a GitHub Actions scheduled workflow (`vendor-review-reminder.yml`) that opens a GitHub Issue annually with a checklist to re-verify each sub-processor's SOC 2 status.

3. **DPA links:** For each sub-processor, add a link to their Data Processing Agreement; execute DPAs where not yet signed.

---

### C-7. Auth Middleware Coverage Enforcement (MEDIUM)

**Gap:** All Edge Functions set `verify_jwt = false` in `config.toml`, relying entirely on `_shared/auth.ts`. A single function that skips `resolveAuthContext()` exposes the full database to unauthenticated access. No automated check enforces this.

**Implementation:**

1. **CI lint rule** (extends C-2 item 1): Script `scripts/check-auth-coverage.ts` — parse each `supabase/functions/*/index.ts`, verify `resolveAuthContext` or `resolveApiKeyContext` is called. Also assert it is called *before* the first `supabase.from(` usage. Integrate into `pr.yml` as a required check.

2. **Integration test:** Add a Playwright / `deno test` case that calls each public Edge Function endpoint without an `Authorization` header and asserts `401` response. Run in `deploy-staging.yml` post-deploy smoke test.

3. **Document the pattern:** Add a `docs/security/auth-pattern.md` explaining why `verify_jwt = false` is intentional and what every function must call as a substitute.

---

### C-8. Penetration Testing & Vulnerability Management (LOW)

**Gap:** No evidence of security testing beyond automated CI checks.

**Implementation:**

1. **Annual penetration test:** Engage a third-party pen tester annually. Store the most recent report summary in `docs/security/pentest-latest-summary.md` (no raw findings — those stay confidential).

2. **Scope for first pen test:** Focus on multi-tenant isolation (can org A read org B's data?), API key enumeration resistance, BYOK key extraction, rate limit bypass, and Stripe webhook replay.

3. **Remediation SLAs:** Document SLAs in `docs/security/vuln-management.md`:
   - Critical: fix within 24h
   - High: fix within 7 days
   - Medium: fix within 30 days
   - Low: fix within 90 days

---

### C-9. `last_used_at` Column on `api_keys` (LOW)

**Gap:** There is no `last_used_at` timestamp on `private.api_keys`, making access reviews (C-3) and staleness detection impossible.

**Implementation:**

1. **Migration:** `ALTER TABLE private.api_keys ADD COLUMN last_used_at TIMESTAMPTZ;`

2. **Update on use:** In `_shared/auth.ts`, after a successful `resolveApiKeyContext()`, fire-and-forget `UPDATE private.api_keys SET last_used_at = now() WHERE id = $1`. Use a separate Supabase client call to avoid blocking the request; log but don't fail if the update errors.

---

### C-10. Master Encryption Key Rotation Procedure (LOW)

**Gap:** BYOK credentials are encrypted with AES-256-GCM using versioned master keys (`ENCRYPTION_KEY_V1`, `ENCRYPTION_KEY_V2`, etc.) stored in Deno environment. Key rotation support is noted in the codebase but no procedure or tooling exists to actually execute a rotation.

**Implementation:**

1. **`docs/runbooks/key-rotation.md`:** Document:
   - How to generate a new versioned key
   - How to deploy the new key to Deno environment without decryption outage
   - How to re-encrypt all existing BYOK credentials to the new key version
   - How to verify re-encryption success before removing the old key version

2. **Re-encryption script** (`scripts/rotate-byok-keys.ts`): Admin-only Deno script that:
   - Reads all `private.api_keys` rows where `byok_encrypted_key IS NOT NULL`
   - Decrypts with old key version, re-encrypts with new key version
   - Updates rows in a single transaction
   - Logs success/failure count to stdout

---

## Test & Tooling

### 15. SDK not yet published to npm / PyPI
- TypeScript SDK dist is built (`sdk/typescript/dist/`). Requires `NPM_TOKEN` GitHub Actions secret before `sdk-publish.yml` can publish `@lexio/sdk` to npm.
- Python SDK dist is built (`sdk/python/dist/`). Requires PyPI Trusted Publisher configured for `lexio-sdk` (GitHub repo `lexio`, workflow `sdk-publish.yml`).
- Both SDKs will publish automatically on next push to `main` that touches `sdk/**` once prerequisites are in place.

### 16. Bruno test scripts — all failing
- All Bruno API test collections need to be reviewed and updated.
- Endpoint paths, auth headers, and request bodies may be stale vs current edge function contracts.
- **Action:** Re-run each collection, identify failing scripts, update to match current function signatures and Supabase project URL.

---

## Completed (for reference)

| Item | Resolved |
|---|---|
| Models stuck on "Fetching models…" | 2026-06-13 — removed stale `.eq("is_active")` filter |
| `composite_score` null — Ollama SSL `CaUsedAsEndEntity` | 2026-06-13 — regenerated cert with `CA:FALSE`; added `OLLAMA_CA_CERT` secret |
| `validate-request` / `promote-version` stale deploys | 2026-06-13 — redeployed from local codebase |
| Eval pipeline end-to-end (submit → score → DB) | 2026-06-13 — confirmed `composite_score: 1.0000` via `ollama:phi3.5` |
| Judge prompt SDK fetch (`evaluator-criterion-judge`) | 2026-06-13 — confirmed `sdk-fetch-prompt` fires before each eval |
| PR #23 merge conflicts (`check-quotas`, `sdk-list-comparisons`, `sdk-list-prompts`) | 2026-06-14 — resolved and merged to main |
| BYOK provider key management — no UI or SDK surface | 2026-06-14 — dashboard UI (`/settings/provider-keys`), `manage-provider-key` edge function, SDK `byokKeys` option added |
| `manage-provider-key` — no role/plan guard, broken `created_by`, non-unique `key_hash`, invalid SQL constraint syntax | 2026-06-14 — fixed: owner/admin role required; Pro+ plan + `byok_enabled` checked; `created_by` looked up; random `key_hash` per insert; partial unique index replaces invalid partial unique constraint |
| Provider-credential rows leaked into API Keys page count and key limit | 2026-06-14 — fixed: `my_api_keys` view excludes `__byok__%` rows |
| Provider keys page swallowed load errors silently | 2026-06-14 — fixed: `loadError` state surfaced with plan-aware message |
| BYOK unique index blocked remove → re-add of same provider | 2026-06-14 — fixed: index predicate extended to `WHERE byok_provider IS NOT NULL AND revoked_at IS NULL`; repair migration added as `20260614000300_fix_byok_index_active_only.sql` |
| Duplicate migration version `20260614000200` (conflict with `expose_result_safety_fields`) | 2026-06-14 — fixed: BYOK repair migration renamed to `20260614000300` |

## Completed (continued)

| Item | Resolved |
|---|---|
| RLS not enabled on private tables — service role bypasses all access control | 2026-06-16 — migrations 20260616000100–000400 applied: audit_log, lexio_worker role, SECURITY DEFINER functions, RLS on all 16 private tables |
| Supabase Edge Functions using service role for all writes | 2026-06-16 — replaced with SECURITY DEFINER RPCs in `api.*` schema; org_id extracted from JWT inside DB |
| Python FastAPI backend missing | 2026-06-16 — `backend/` created: auth, evaluator, PAE, rate limiting, SDK routes, dashboard routes, ARQ jobs, Stripe webhook, 52 tests |
| 30 Edge Functions ported to Python, obsolete ones removed | 2026-06-16 — 25 edge functions deleted; only `on-user-signup` remains |
| Nginx + TLS on Oracle VM | 2026-06-16 — `api.lexio.studio` live on HTTPS, cert auto-renews via certbot timer |
| Supabase service role key stored in `.env` on VM disk | 2026-06-16 — migrated to OCI Vault (Alexia); instance principal auth; `lexio-secrets.service` systemd unit fetches at boot |
| `rotate-byok-master-key` edge function (obsolete after Vault migration) | 2026-06-16 — deleted; Supabase Vault handles key management natively |
| Frontend dashboard call sites using Supabase Edge Function names | 2026-06-16 — all 7 pages updated to call Python backend routes (`dashboard/*`, `sdk/*`) via `callFunction` |
