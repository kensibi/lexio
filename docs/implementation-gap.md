# Lexio Implementation Gaps & Action Plan

**Date:** 2026-06-13  
**Status:** High-priority backlog for Alpha/Canary readiness.

---

## 1. SDK Contract Drift (Critical)

**Issue:** The TypeScript and Python SDKs are out of sync with the Edge Function response shapes and endpoints.

### 1.1 `listPrompts` Response Shape
*   **Edge Function (`sdk-list-prompts`):** Returns `{ prompts: Prompt[], total: number }`.
*   **TS SDK:** Expects `{ data: PromptMetadata[], total: number }`.
*   **Python SDK:** Expects `{ data: List[PromptMetadata], total: int }`.
*   **Action:** Update both SDKs to expect `prompts` key instead of `data`.

### 1.2 `latest_version` Type Mismatch
*   **Edge Function:** Returns `latest_version` as an object `{ id, version_number, label }`.
*   **TS SDK:** Expects `latestVersion` as a `number`.
*   **Python SDK:** Expects `latest_version` as a `int`.
*   **Action:** Update SDK types to accept the version object or map it to a number during parsing.

### 1.3 Python SDK Endpoint Mismatch
*   **Issue:** Python `check_entitlement` calls `/check-quotas`.
*   **Requirement:** `/check-quotas` requires a QStash signature (internal billing). Users must call `/get-entitlement`.
*   **Action:** Update Python SDK `check_entitlement` and `get_quota_status` to use `/get-entitlement`.

---

## 2. Frontend Realtime & UX (High)

**Issue:** The Comparison Detail page is static and lacks core analysis features.

### 2.1 Missing Realtime Updates
*   **Issue:** `CompareDetailPage` fetches data once on mount. If the comparison is "pending", it never updates.
*   **Action:** 
    *   Subscribe to the Supabase Realtime Broadcast channel `comparison_result:${id}`.
    *   Implement a 3-second polling fallback if the WebSocket is disconnected.
    *   Trigger a full refetch of `my_comparison_results` when a notification arrives.

### 2.2 Visibility of Safety & PII
*   **Issue:** Backend performs PII redaction and safety flagging, but the UI doesn't show it.
*   **Action:** 
    *   Add a "PII Redacted" badge to cards where `pii_redacted` is true.
    *   Add a "Safety Warning" indicator if `safety_status` is `flagged`.
    *   Show "Output Redacted" placeholder if `raw_output_stored` is false.

### 2.3 Result Sorting & Filtering
*   **Requirement:** Sort results by Composite Score, Cost, Latency, or Token Count.
*   **Action:** Add a "Sort by" dropdown to the results grid.

---

## 3. Concurrency & Spend Controls (High)

**Issue:** Enforcement of limits is non-atomic or happens too late.

### 3.1 Non-Atomic Concurrency Limits
*   **Issue:** `submit-comparison` uses a `get` then `incr` pattern in Redis.
*   **Action:** Implement a Redis Lua script for atomic "Check-and-Increment" to prevent race conditions.
*   **Script Logic:** `if redis.call('get', KEYS[1]) < ARGV[1] then return redis.call('incr', KEYS[1]) else return nil end`.

### 3.2 Post-Invocation Cost Checking
*   **Issue:** `max_estimated_cost_usd` is checked *after* the provider call is complete.
*   **Action:** 
    *   Load `model_configurations` in the Edge Function.
    *   Calculate `estimated_cost = (input_tokens / 1000 * input_price) + (max_output / 1000 * output_price)`.
    *   Abort *before* calling the provider if the estimate exceeds the ceiling.

---

## 4. Infrastructure & Security (Medium)

### 4.1 Realtime Authorization Wiring
*   **Issue:** `validate_comparison_access` exists in SQL but its invocation in the Realtime `SUBSCRIBE` hook is not verified in the deployment configs.
*   **Action:** Verify and document the configuration for Supabase Realtime authorization hooks to prevent metadata leakage.

### 4.2 Required Variable Enforcement
*   **Issue:** Server-side `run-tests` renders templates but doesn't strictly reject requests with missing "Required" variables (it just leaves the `{{brackets}}`).
*   **Action:** Ensure `validateVariables` in `_shared/variables.ts` is called and returns an error if `missingRequired` is populated.

---

## 5. Summary of Affected Files

| Component | File Path |
| :--- | :--- |
| **TS SDK** | `sdk/typescript/src/client.ts` |
| **Python SDK** | `sdk/python/lexio/client.py` |
| **Frontend** | `frontend/app/app/compare/[id]/page.tsx` |
| **Backend** | `supabase/functions/submit-comparison/index.ts` |
| **Backend** | `supabase/functions/run-comparison/index.ts` |
| **Backend** | `supabase/functions/run-tests/index.ts` |
| **Infrastructure** | `supabase/config.toml` (Realtime hooks) |
