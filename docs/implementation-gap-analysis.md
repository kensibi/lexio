# Lexio Implementation Gap Analysis

**Date:** 2026-06-13  
**Scope:** Repository review against PRDs in `PRD/`, with emphasis on backend Edge Functions, database migrations, SDKs, and compare UI.  
**Status:** Action plan for closing implementation gaps before alpha/canary rollout.

---

## Executive Summary

Lexio has the core shape described in the PRDs: private Supabase schema, API views, Edge Functions, SDKs, QStash async execution, Redis-backed rate limiting, prompt versioning, and a compare UI. The main risks are contract drift between schema/functions/SDKs, incomplete accounting and entitlement flows, incomplete multi-prompt test execution, and missing product features required by the prompt comparison PRD.

The highest-priority fixes are:

1. Separate user/API quota preflight from the scheduled `check-quotas` billing job.
2. Repair token accounting and billing ledger queries.
3. Fix `sdk-fetch-prompt` to match the actual schema and SDK contract.
4. Redesign comparison result persistence for full `prompts x models` matrices.
5. Fix realtime compare UI behavior so notifications trigger result fetches.
6. Implement missing SDK list endpoints or remove SDK methods until supported.
7. Build the missing suggestion, feedback, privacy, safety, and retention surfaces required by the PRD.

---

## Shipped Since Last Analysis

### Prompt Regression CI Layer ✅ (2026-06-14)

A complete prompt regression and CI/CD quality gate layer has been added as a separate, conflict-free module:

- **New edge function:** `supabase/functions/prompt-regression/index.ts` — stateless, synchronous, no DB writes, no migrations. Resolves stable + candidate versions, invokes the model against both in parallel, scores via the shared evaluator, returns `{ passed, delta, baselineScore, candidateScore, results[] }`.
- **TypeScript SDK:** `sdk/typescript/src/regression.ts` — `LexioRegressionClient` with `checkRegression()`, `checkPRCommit()`, `checkPipelineTollgate()`. Exported from `@kenlexio/sdk`.
- **Python SDK:** `sdk/python/lexio/regression.py` — `LexioRegressionClient` (sync) and `AsyncLexioRegressionClient` (async). Both exported from `lexio`.
- **Docs:** `sdk/README.md` — full SDK reference with examples for all methods across TypeScript and Python.
- **Root README:** Updated to reflect full project scope and SDK capabilities.
- **PRD updated:** `PRD/lexio-sdk-design.md` Section 3.3 and `PRD/lexio-edge-functions.md` register.

No existing files were modified outside of one-line export additions to `sdk/src/index.ts` and `sdk/python/lexio/__init__.py`.

---

## Gap Inventory

### 1. SDK Entitlement Endpoint Is Not User-Callable

**Severity:** Critical  
**Area:** SDK / Edge Functions / Quota preflight  
**PRD expectation:** The SDK exposes `checkEntitlement()` / `getQuotaStatus()` for authenticated API-key callers and uses it before model invocations.

**Current implementation:**  
The TypeScript and Python SDKs call `GET /functions/v1/check-quotas`. That function rejects all requests that do not have a QStash signature because it is implemented as an hourly internal billing/aggregation job.

**Impact:**  
SDK entitlement checks always fail with 401 for normal users. SDK preflight, entitlement caching, and quota error shaping cannot work as designed.

**Recommended fix:**

- Split responsibilities:
  - Keep `check-quotas` as an internal scheduled billing/quota aggregation job.
  - Add a user-facing endpoint such as `get-entitlement` or `quota-status`.
- The user-facing endpoint should accept `x-api-key` and session JWT, resolve org context, and return:
  - `plan`
  - `org_id`
  - `team_id`
  - `byok_enabled`
  - `remaining_tokens`
  - `reset_at`
  - `concurrent_comparisons_allowed`
  - current rate-limit state where useful
- Update TypeScript and Python SDKs to call the new endpoint.
- Add integration tests proving API-key callers can call the endpoint and QStash-only endpoints still reject user traffic.

---

### 2. Billing Aggregation Uses the Wrong Timestamp Column

**Severity:** Critical  
**Area:** Billing / Token usage / SQL schema drift  
**PRD expectation:** Hourly quota and Stripe overage reporting use `private.token_usage` as the authoritative billable token ledger.

**Current implementation:**  
`private.token_usage` defines `recorded_at`, but `check-quotas` filters `.gte("created_at", ...)` and `.lt("created_at", ...)`.

**Impact:**  
Hourly aggregation can fail or produce empty usage totals, causing incorrect quota snapshots, billing ledger rows, and Stripe metered overage reporting.

**Recommended fix:**

- Replace `created_at` with `recorded_at` in `check-quotas`.
- Add a DB or integration test that inserts known `token_usage` rows and verifies the hourly ledger totals.
- Consider adding a view or SQL function for hourly token aggregation so application code does not duplicate schema column names.

---

### 3. Session-Originated Token Usage Violates `api_key_id NOT NULL`

**Severity:** Critical  
**Area:** Accounting / Dashboard comparisons  
**PRD expectation:** Comparisons may be initiated from either SDK API keys or authenticated dashboard sessions. Both should be billable and auditable.

**Current implementation:**  
The initial `token_usage` migration makes `api_key_id` `NOT NULL`. Later migration `20260607000100_invocation_idempotency.sql` uses `ADD COLUMN IF NOT EXISTS api_key_id`, which does not relax the existing `NOT NULL` constraint. `run-comparison` and `run-tests` insert `api_key_id: null` for session-authenticated runs.

**Impact:**  
Dashboard/session comparisons can complete provider calls but fail token accounting. This creates billing holes and may leave `comparison_results.accounting_done` inconsistent depending on error handling.

**Recommended fix:**

- Add a migration:
  - `ALTER TABLE private.token_usage ALTER COLUMN api_key_id DROP NOT NULL;`
- Validate that `user_id` is present when `api_key_id` is null, using either:
  - a check constraint: `api_key_id IS NOT NULL OR user_id IS NOT NULL`
  - or application-level validation with tests.
- Update implementation docs to clarify that token usage rows may be keyed by API key or user.
- Add tests for both API-key and session-authenticated accounting paths.

---

### 4. Multi-Prompt Test Matrices Are Not Represented Correctly

**Severity:** Critical  
**Area:** `run-tests` / schema design / SDK contract  
**PRD expectation:** `runTests()` executes the full cartesian product of `prompts x models` and returns results in that order.

**Current implementation:**  
`run-tests` resolves all prompts, but both sync and async persistence create one `comparisons` row with only the first prompt version and first variable set. `comparison_results` has a unique constraint on `(comparison_id, model_id)`, so multiple prompts against the same model collide. The async path delegates to `run-comparison`, which only knows a single `prompt_version_id` or raw prompt.

**Impact:**  
Any SDK test with more than one prompt and overlapping models returns incomplete or incorrect results. Token usage is also deduped incorrectly by `(comparison_id, model_id)`.

**Recommended fix:**

Choose one of these designs:

**Option A: One comparison per prompt.**
- For async `run-tests`, create one comparison per prompt entry.
- Return a parent `run_id` and child comparison IDs.
- Add a `test_runs` table to group child comparisons.

**Option B: First-class test run schema.**
- Add:
  - `private.test_runs`
  - `private.test_run_items`
  - `private.test_run_results`
- Store one result per `(run_id, prompt_index or prompt_version_id, model_id)`.
- Keep `comparisons` for dashboard A/B comparison workflows.

**Option C: Extend comparison schema.**
- Add `prompt_version_id` or `prompt_entry_id` to `comparison_results`.
- Change uniqueness to `(comparison_id, prompt_version_id, model_id)` or `(comparison_id, prompt_index, model_id)`.
- Update `token_usage` uniqueness similarly.

Recommended: **Option B** if SDK test runs are product-significant; otherwise **Option A** is the smallest safe fix.

---

### 5. `sdk-fetch-prompt` Does Not Match Schema or SDK Contract

**Severity:** High  
**Area:** SDK prompt fetch / Edge Function  
**PRD expectation:** SDK can fetch by slug, stable version, specific version, or tag, and returns fields needed for interpolation and auditability.

**Current implementation:**  
`sdk-fetch-prompt` selects `template` and `variable_schema`, but the schema uses `system_prompt`, `user_prompt_template`, and `variables`. The SDK sends `tag` and `version`, while the function reads `label` only. The function returns `version_number` and `label`, while SDK expects `version` and `tag`.

**Impact:**  
SDK `getPrompt()` either fails at query time or returns a shape that the SDK cannot parse correctly.

**Recommended fix:**

- Update function query to select:
  - `id`
  - `version_number`
  - `label`
  - `is_stable`
  - `system_prompt`
  - `user_prompt_template`
  - `variables`
  - `model_hint`
  - joined prompt fields
- Accept query params:
  - `slug`
  - `tag`
  - `version`
  - optional `prompt_version_id` if desired
- Return SDK contract fields:
  - `slug`
  - `version`
  - `tag`
  - `system_prompt`
  - `user_prompt_template`
  - `variables`
  - `model_hint`
  - `cached_at: null`
- Keep backward-compatible aliases only if a published SDK already depends on them.
- Add SDK integration tests for stable, tag, and version fetch.

---

### 6. Compare Realtime Path Completes Cards With Empty Outputs

**Severity:** High  
**Area:** Frontend compare UI / Realtime integration  
**PRD expectation:** Realtime notifications should be minimal and trigger a fetch of full result details. Polling should be a fallback.

**Current implementation:**  
The DB trigger intentionally omits `output_text`, token counts, and score JSON from the notification payload. The frontend broadcast handler expects those fields and marks a result complete immediately, filling missing output with an empty string.

**Impact:**  
If realtime arrives before polling, users see complete cards with blank outputs and missing token/cost metrics.

**Recommended fix:**

- Keep the minimal DB notification payload.
- Change frontend realtime handler to:
  - mark the relevant model as "updating" or keep it "running"
  - fetch `api.my_comparison_results` for that comparison/model
  - only mark complete after full row data is loaded
- Avoid using React state captured at submit time for the 120s timeout; store running state in a ref or derive timeout from result statuses.
- Add frontend tests or Playwright coverage for realtime-first and polling-first flows.

---

### 7. Concurrent Comparison Limits Are Not Enforced

**Severity:** High  
**Area:** Rate limiting / Redis counters  
**PRD expectation:** Plans enforce concurrent comparison limits atomically.

**Current implementation:**  
`submit-comparison` reads `lx:{env}:rl:{org_id}:concurrent`, but never increments it on submit and `run-comparison` never decrements it on completion. The PRD calls for atomic check-and-increment, ideally via Lua.

**Impact:**  
Concurrent limits are effectively unenforced unless another process manages that key.

**Recommended fix:**

- Implement Redis Lua or equivalent atomic operation:
  - read current count
  - if count >= limit, reject
  - else increment and set short TTL
- Decrement in `run-comparison` in a `finally`-style block on complete/failed.
- Use a TTL long enough for expected job duration but short enough to self-heal abandoned jobs.
- Include `run-tests` async path in the same concurrency accounting.
- Add tests for limit reached, completion decrement, and abandoned-key TTL behavior.

---

### 8. SDK Exposes Missing List Endpoints

**Severity:** High  
**Area:** SDK / Edge Function coverage  
**PRD expectation:** SDK exposes `listPrompts()` and `listComparisons()` for observability and prompt discovery.

**Current implementation:**  
SDKs call:
- `/sdk-list-prompts`
- `/sdk-list-comparisons`

No matching Edge Function directories exist.

**Impact:**  
Published SDK methods fail at runtime.

**Recommended fix:**

- Either implement both functions or remove/deprecate SDK methods until the endpoints are available.
- `sdk-list-prompts` should support `tags`, `page`, and `page_size`, scoped by API key org.
- `sdk-list-comparisons` should support `prompt_slug` and `limit`, scoped by API key org.
- Add route-level tests and SDK tests.

---

### 9. Idempotency Key Is Only Used as QStash Deduplication ID

**Severity:** Medium  
**Area:** SDK retries / async job creation  
**PRD expectation:** Repeated submissions with the same idempotency key should dedupe repeated comparison/test creation.

**Current implementation:**  
`run-tests` passes `idempotency_key` as the QStash deduplication ID, but still creates a new comparison row before publishing.

**Impact:**  
Client retry after a network failure can create duplicate comparison rows, even if QStash dedupes downstream delivery.

**Recommended fix:**

- Add `idempotency_key` to a request tracking table or to `comparisons` / `test_runs`.
- Enforce unique `(organisation_id, idempotency_key)` where non-null.
- On duplicate, return the original run/comparison record.
- Apply the same pattern to `submit-comparison` if public clients can retry it.

---

### 10. Cost Ceiling Is Checked After Provider Spend Occurs

**Severity:** Medium  
**Area:** Spend controls / SDK `maxEstimatedCostUsd`  
**PRD expectation:** `max_estimated_cost_usd` should prevent runaway spend before execution where possible.

**Current implementation:**  
The sync path checks `max_estimated_cost_usd` after each provider call has already completed and cost has already been incurred.

**Impact:**  
The limit bounds further calls but does not prevent the call that pushes spend over the threshold.

**Recommended fix:**

- Pre-estimate cost before each call using:
  - prompt text length/tokenizer estimate
  - model max output tokens
  - model pricing
- Abort before invocation if projected cost would exceed the threshold.
- Retain post-call accounting as the authoritative actual cost.
- Surface both `estimated_cost_usd` and actual `cost_usd` where useful.

---

### 11. Realtime Authorization Function Is Defined But Not Wired

**Severity:** Medium  
**Area:** Realtime security  
**PRD expectation:** A user with a valid JWT must not subscribe to another org's comparison channel by guessing a UUID.

**Current implementation:**  
`private.validate_comparison_access()` exists, but the repo does not show the Supabase Realtime authorization hook/configuration that invokes it on channel subscribe.

**Impact:**  
If Realtime Broadcast authorization is not configured externally, channel names act as bearer-like secrets. A guessed comparison ID could leak minimal score metadata.

**Recommended fix:**

- Document and automate the Realtime authorization configuration.
- Add deployment verification that channel authorization calls `validate_comparison_access`.
- Consider avoiding direct comparison IDs in channel names if Supabase auth hook support is incomplete in the target environment.

---

### 12. Prompt Variable Validation Is Incomplete

**Severity:** Medium  
**Area:** Prompt rendering / SDK and server consistency  
**PRD expectation:** Missing required variables should be rejected consistently; extra variables ignored.

**Current implementation:**  
SDKs check `variables[*].required` only after fetch. Server-side `run-tests` replaces provided placeholders but does not reject unreplaced required variables. `sdk-fetch-prompt` currently returns the wrong schema field.

**Impact:**  
Dashboard or direct API calls can invoke providers with unresolved `{{variable}}` placeholders, producing poor outputs and billable waste.

**Recommended fix:**

- Normalize variable schema shape in `prompt_versions.variables`.
- Add shared server utility to:
  - extract placeholders
  - validate required variables
  - render templates
  - detect unreplaced placeholders
- Use it in `sdk-fetch-prompt`, `run-tests`, `run-comparison`, and prompt editor validation.
- Keep SDK validation as client-side convenience, not the enforcement boundary.

---

### 13. Product Requirements Missing: Suggestions, Feedback, and Apply Flow

**Severity:** High for PRD completeness  
**Area:** Prompt comparison product  
**PRD expectation:** Users can request 1-3 ranked prompt improvement suggestions with rationale, confidence, estimated token/cost impact, preview/apply controls, and feedback capture.

**Current implementation:**  
No complete suggestion generation endpoint, suggestion persistence table, apply flow, feedback events, or UI suggestion panel was found.

**Impact:**  
The product does not yet satisfy the core "Prompt Comparison & Suggestion" PRD beyond running model comparisons.

**Recommended fix:**

- Add tables:
  - `private.prompt_suggestions`
  - `private.suggestion_events`
  - optionally `private.evaluation_feedback`
- Add Edge Functions:
  - `generate-suggestions`
  - `apply-suggestion`
  - `record-feedback`
- Suggestion records should include:
  - source comparison/result IDs
  - revised prompt text
  - rationale
  - confidence
  - estimated token/cost direction
  - model/version metadata
  - idempotency fingerprint
- UI should add:
  - request suggestions action
  - suggestion panel
  - preview and apply controls
  - feedback controls
- Applying a suggestion should create a new prompt version or candidate, then re-run comparison with audit trail.

---

### 14. Product Requirements Missing: Safety, PII, Retention, and Raw Output Controls

**Severity:** High for privacy/compliance readiness  
**Area:** Security / Compliance / Data retention  
**PRD expectation:** PII detection/redaction before external model calls, org-level raw output storage controls, retention periods, safety indicators, encryption where required.

**Current implementation:**  
No clear PII detection/redaction pipeline, org retention settings, raw-output opt-out handling, safety status/rationale fields, or retention cleanup job was found.

**Impact:**  
External model calls and stored outputs may violate stated privacy requirements. The compare UI cannot show safety state as required.

**Recommended fix:**

- Add org policy columns/table:
  - `raw_output_storage_enabled`
  - `retention_days`
  - `pii_redaction_mode`
  - `safety_policy_level`
- Add pre-invocation PII detection/redaction utility.
- Store redaction metadata separately from raw content.
- Add result fields:
  - `safety_status`
  - `safety_rationale`
  - `pii_redacted`
  - `raw_output_stored`
- Add retention cleanup scheduled function.
- Update UI to display safety indicators and explain redaction/storage state.

---

### 15. Compare UI Missing Sorting, Filtering, and Full Cost Breakdown

**Severity:** Medium  
**Area:** Frontend UX  
**PRD expectation:** Compare UI supports sorting by score, cost, token count, or safety risk; filtering safe/suggested outputs; visible prompt/completion/total token and estimated cost breakdown.

**Current implementation:**  
The current compare UI shows output cards and a compact stats footer, but does not provide sorting/filtering controls or full component score/safety details.

**Impact:**  
The UI is usable for raw comparison but does not meet the PRD acceptance criteria for analysis and finance review.

**Recommended fix:**

- Add sort controls for:
  - composite score
  - cost
  - total tokens
  - latency
  - safety risk once implemented
- Add per-card breakdown:
  - prompt tokens
  - completion tokens
  - total tokens
  - estimated cost
  - model parameters
  - component scores and explanation
- Add high-cost thresholds and indicators.
- Add filters after suggestions/safety are implemented.

---

### 16. Frontend Lint Fails

**Severity:** Medium  
**Area:** Frontend quality gate  
**Current result:** `npm run lint` in `frontend` fails with 7 errors.

**Failures observed:**

- Unescaped apostrophe in dashboard page.
- `setState` called synchronously inside effects in prompt creation and onboarding components.
- Explicit `any` in chart components.
- Warnings for unused imports and hook dependencies.

**Impact:**  
CI will fail if lint is enforced. React compiler/lint rules also point at avoidable render behavior.

**Recommended fix:**

- Fix unescaped text.
- Replace effect-driven derived state with computed values where possible.
- Type chart data instead of `any`.
- Remove unused imports.
- Review hook dependencies intentionally.

---

## Recommended Remediation Plan

### Phase 0: Stabilize Contracts

1. Fix `sdk-fetch-prompt` schema/response contract.
2. Add user-facing entitlement endpoint and update SDKs.
3. Implement or remove SDK list endpoints.
4. Add integration tests for SDK prompt fetch, entitlement, list prompts, and list comparisons.

### Phase 1: Repair Accounting and Billing

1. Drop `NOT NULL` from `token_usage.api_key_id`.
2. Change billing aggregation to use `recorded_at`.
3. Add tests for API-key and session token accounting.
4. Add tests for hourly ledger aggregation and Stripe idempotency behavior.

### Phase 2: Fix Execution Semantics

1. Redesign multi-prompt test run persistence.
2. Add real idempotency-key persistence.
3. Enforce concurrent comparison limits atomically.
4. Move cost threshold checks before provider calls where possible.

### Phase 3: Make Realtime Reliable and Secure

1. Change realtime handler to fetch full result rows after minimal notifications.
2. Verify and automate Realtime channel authorization.
3. Add timeout and fallback polling tests.

### Phase 4: Complete Product Requirements

1. Implement suggestions and apply flow.
2. Add feedback event capture.
3. Add safety, PII, retention, and raw-output controls.
4. Add compare sorting/filtering and richer token/cost/score breakdown.

### Phase 5: Quality Gates

1. Fix frontend lint.
2. Add backend integration tests for high-risk functions.
3. Add SDK contract tests against mocked and live-compatible responses.
4. Add migration/schema drift checks to CI.

---

## Suggested Acceptance Checklist

- SDK `checkEntitlement()` succeeds for a valid API key.
- SDK `getPrompt()` works for stable, tag, and version fetch.
- SDK `runTests()` correctly returns every `prompt x model` pair.
- Duplicate `idempotency_key` submissions return the original run.
- Dashboard and API-key runs both write valid `token_usage` rows.
- Hourly billing ledger matches inserted token usage rows.
- Realtime-first compare completion displays full output and token/cost metrics.
- Concurrent comparison limit rejects the request that exceeds plan capacity.
- Compare UI includes score, component metrics, prompt/completion tokens, total tokens, cost, model parameters, and safety state.
- Suggestions can be generated, previewed, applied, and audited.
- PII/redaction and raw-output storage policies are enforced before provider calls.
- Frontend lint, SDK typecheck, and Python compile/tests pass in CI.
