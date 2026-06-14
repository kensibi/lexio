# Pending Changes & Known Issues

**Last updated:** 2026-06-14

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
