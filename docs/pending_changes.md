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

---

## Test & Tooling

### 12. Bruno test scripts — all failing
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
