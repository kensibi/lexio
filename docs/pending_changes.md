# Pending Changes & Known Issues

**Last updated:** 2026-06-16

---

## Active Issues

### 1. Subscription / paid plans — Day 2
- Upgrade buttons, Stripe Customer Portal link, and invoice history intentionally removed from `/app/settings/billing`.
- Pro and Team plans display as "Paused / Not selectable" in the plan comparison table.
- `create-billing-portal` Python route exists but is not called from the UI.
- **Action when ready:** restore `handleUpgrade` / `handleManageBilling` calls, re-wire the Stripe portal button, restore plan prices and feature lists.

### 2. BYOK inline keys not supported on async `run-tests` path
- When `run-tests` falls back to async (>4 invocations), the ARQ job has no mechanism to receive inline BYOK keys passed at call time.
- **Workaround:** Register provider keys via the dashboard (Settings → Provider Keys) for async runs.

### 3. `api_key_id NOT NULL` constraint blocks session-token flows
- Authenticated API calls using session tokens (not API keys) may fail the NOT NULL constraint on `private.token_usage.api_key_id`.
- **Action:** Make `api_key_id` nullable or populate a sentinel value for session-token calls.

### 4. Multi-prompt test matrices incomplete
- Test runs spanning multiple prompt versions × multiple models are not persisted correctly in the current schema.

### 5. Safety / PII / retention controls missing
- PRD requires PII redaction, content safety checks, and data retention enforcement; `cleanup_retention` ARQ cron exists but safety pipeline is absent.

---

## Test & Tooling

### 6. SDK not yet published to npm / PyPI
- TypeScript SDK dist is built (`sdk/typescript/dist/`). Requires `NPM_TOKEN` GitHub Actions secret before `sdk-publish.yml` can publish `@kenlexio/sdk` to npm.
- Python SDK dist is built (`sdk/python/dist/`). Requires PyPI Trusted Publisher configured for `lexio-sdk`.
- Both SDKs will publish automatically on next push to `main` touching `sdk/**` once prerequisites are in place.

### 7. Test coverage below target
- Backend test suite: ~51% coverage. Target is 80%.
- **Action:** Add tests for dashboard routes, jobs (run_comparison, score_outputs), and middleware.

### 8. E2E tests not wired to CI
- Playwright smoke test exists (`frontend/e2e/lexio-smoke.spec.ts`) but is not wired to GitHub Actions and currently fails.
- **Action:** Fix smoke test, add to PR workflow, extend to cover BYOK key management and eval pipeline.

### 9. SDK polish to production readiness
- Both SDKs need: versioned releases, changelog, full docstrings/JSDoc, input validation with clear error messages.
- **Action:** Audit public API surface, write docs, publish `0.1.0` once prerequisites in §6 are met.

---

## SOC 2 Compliance Requirements

> Items ordered by auditor priority. High items will be flagged as findings by any SOC auditor.

### C-3. Periodic Access Review Mechanism (HIGH)
- No mechanism to review and recertify active API keys or user roles within orgs.
- **Action:** Add `last_used_at` to `private.api_keys`; build weekly cron to email org owners stale keys/users; add "Access Review" tab to dashboard settings.

### C-4. Security Monitoring & Alerting (MEDIUM)
- No alerting on authentication failures, anomalous usage, or rate-limit breaches.
- **Action:** Log auth failures to `private.auth_failures`; add Logflare alerting rules for auth failures >20/min, rate-limit breaches >50/min per org, billing reconciliation flags.

### C-5. Incident Response & Disaster Recovery Runbooks (MEDIUM)
- No documented procedures for security incidents, data breaches, or service outages.
- **Action:** Write `docs/runbooks/incident-response.md` and `docs/runbooks/disaster-recovery.md`.

### C-6. Vendor Risk & Sub-processor Register (MEDIUM)
- No documented vendor risk assessments or sub-processor register.
- **Action:** Write `docs/sub-processors.md` listing Supabase, Vercel, Upstash, Stripe, Cloudflare, OpenRouter, and model providers.

### C-8. Penetration Testing & Vulnerability Management (LOW)
- No evidence of security testing beyond automated CI checks.
- **Action:** Engage third-party pen tester annually; document remediation SLAs in `docs/security/vuln-management.md`.

### C-9. `last_used_at` Column on `api_keys` (LOW)
- No `last_used_at` timestamp on `private.api_keys`; blocks staleness detection and access reviews.
- **Action:** `ALTER TABLE private.api_keys ADD COLUMN last_used_at TIMESTAMPTZ;`; update on successful API key auth in Python backend.

---

## Completed

| Item | Resolved |
|---|---|
| Models stuck on "Fetching models…" | 2026-06-13 — removed stale `.eq("is_active")` filter |
| `composite_score` null — Ollama SSL error | 2026-06-13 — regenerated cert with `CA:FALSE`; added `OLLAMA_CA_CERT` secret |
| Eval pipeline end-to-end (submit → score → DB) | 2026-06-13 — confirmed `composite_score: 1.0000` via `ollama:phi3.5` |
| PR #23 merge conflicts | 2026-06-14 — resolved and merged to main |
| BYOK provider key management — no UI or SDK surface | 2026-06-14 — dashboard UI, Python route, SDK `byokKeys` option added |
| `manage-provider-key` — role/plan guard, broken `created_by`, non-unique `key_hash` | 2026-06-14 — fixed |
| Provider-credential rows leaked into API Keys page | 2026-06-14 — fixed: `my_api_keys` view excludes `__byok__%` rows |
| BYOK unique index blocked remove → re-add of same provider | 2026-06-14 — fixed: index predicate extended to active rows only |
| RLS not enabled on private tables | 2026-06-16 — migrations 20260616000100–000400 applied: audit_log, lexio_worker role, SECURITY DEFINER functions, RLS on all 16 private tables |
| Python FastAPI backend missing | 2026-06-16 — `backend/` created: auth, evaluator, PAE, rate limiting, SDK + dashboard routes, ARQ jobs, Stripe webhook, 52 tests |
| 25 Supabase Edge Functions | 2026-06-16 — ported to Python and deleted; only `on-user-signup` remains |
| Nginx + TLS on Oracle VM | 2026-06-16 — `api.lexio.studio` live on HTTPS, cert auto-renews via certbot |
| Supabase service role key stored on VM disk | 2026-06-16 — migrated to OCI Vault (Alexia); instance principal auth; systemd fetches at boot |
| `POST /sdk/comparisons` missing | 2026-06-16 — submit-comparison ported to Python |
| `generate-suggestions` / `apply-suggestion` missing | 2026-06-16 — both ported to Python dashboard routes |
| Frontend dashboard calls using Supabase Edge Function names | 2026-06-16 — all 7 pages updated to call `api.lexio.studio` Python routes (PR #32) |
| SDK client and frontend `api.ts` pointing to Supabase | 2026-06-16 — both updated to `https://api.lexio.studio` |
