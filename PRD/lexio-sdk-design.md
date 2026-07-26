# Lexio SDK Detailed Design Document

## 1. Overview
The Lexio SDK provides a standardized, ergonomic, and rate-limit-aware interface for developers to interact with the Lexio API. This document outlines the architectural design and API surface for the SDKs across the supported environments: **Node.js** and **Python**.

**Note:** The SDK is designed explicitly to be CLI and Execution-first. It is intended for use in backend apps and serverless functions to fetch prompts, run multi-model test sequences, and submit comparisons. It is *not* a standalone tool for building dashboard replicas.

## 2. Core Responsibilities
Across all runtimes, the SDK is responsible for:
1. **Authentication:** Managing and attaching the `x-api-key` header to all outgoing requests.
2. **Entitlement Check:** Resolving the caller's plan tier, team membership, and BYOK status before executing model invocations.
3. **Prompt Fetching & Interpolation:** Retrieving prompt templates by slug, optional version, or tag (`sdk-fetch-prompt` endpoint) and safely interpolating runtime variables before returning the payload to the developer.
4. **Multi-Model Test Runner:** Executing a sequence of prompts against a configured set of models and collecting structured results.
5. **Comparison Submission & Result Retrieval:** Submitting programmatic A/B tests and model comparisons, then retrieving the evaluator LLM response synchronously or by polling.
6. **Resilience & Rate Limiting:** Automatically handling `429 Too Many Requests` responses with an exponential backoff strategy (250ms, 500ms, 1000ms).
7. **Caching (Optional):** Providing an optional in-memory caching layer for prompt fetching, keyed by `(slug, tag, version)`, to reduce network overhead on high-throughput applications.

### 2.1. API Contract & Versioning

- **OpenAPI / Schema-first:** The SDK and server SHOULD publish a canonical OpenAPI (or equivalent JSON schema) that defines every endpoint, request/response shape, and shared model. SDKs are generated (or validated) from this spec to avoid client/server drift.
- **API Versioning header:** The server SHOULD support explicit API versioning (e.g. `Accept: application/vnd.lexio.v1+json` or `X-Lexio-API-Version`) and the SDK SHOULD include an `X-Lexio-SDK-Version` header when making requests. Deprecation policy and migration windows MUST be documented.

### 2.2. Entitlement Caching

- **Cached entitlement response:** `checkEntitlement()` MAY be cached client-side for a configurable TTL (`entitlementTtlMs`) to avoid repeated network calls. The SDK should expose `invalidateEntitlement()` to force refresh when a caller suspects quota changes.
- **Staleness handling:** Cached entitlement MUST be treated as advisory; the server remains authoritative. If the server responds with quota errors, the SDK should surface the authoritative entitlement payload in the thrown `LexioQuotaExceededError`.

---

## 3. Architecture & API Surface

### 3.1. Initialization
The client must be initialized with an API key. It should default to picking up the `LEXIO_API_KEY` environment variable.

```typescript
const lexio = new LexioClient({
  apiKey: process.env.LEXIO_API_KEY,
  cache: true,          // optional: enable prompt cache (default: false)
  cacheMaxAge: 300,     // optional: TTL in seconds (default: 300)
});
```

### 3.2. Methods

#### `checkEntitlement()`
* **Description:** Resolves the caller's plan tier, team/org membership, BYOK availability, and remaining quota. Must be called (or implicitly called) before any model invocation. Clients may call this explicitly for preflight checks.
* **Endpoint:** `GET https://api.lexio.dev/functions/v1/check-quotas`
* **Returns:** `EntitlementStatus`

```typescript
interface EntitlementStatus {
  plan: 'free' | 'pro' | 'team' | 'enterprise';
  orgId: string;
  teamId: string | null;
  byokEnabled: boolean;         // true if org has a BYO license key configured
  remainingTokens: number;
  resetAt: string;              // ISO 8601 timestamp
  concurrentComparisonsAllowed: number;
}
```

* **Behavior:**
  - On `free` plan: model invocations are allowed within quota. BYOK is not available.
  - On `pro` plan: individual subscription. BYOK available. Higher limits.
  - On `team` plan: org-level subscription with team membership. BYOK available. Invocations are charged against the org quota, not per-user.
  - If `remainingTokens <= 0` and no BYOK is configured, throws `LexioQuotaExceededError` before making any model call.

---

#### `getPrompt(slug, options?)`
* **Description:** Fetches a prompt by slug. Supports fetching by active stable version, a specific version number, or a named tag (e.g., `"baseline"`, `"v2-candidate"`). Interpolates provided variables into the template.
* **Endpoint:** `GET https://api.lexio.dev/functions/v1/sdk-fetch-prompt`
* **Signature:**

```typescript
getPrompt(
  slug: string,
  options?: {
    variables?: Record<string, string>;
    version?: number;       // fetch a specific version number
    tag?: string;           // fetch by named tag e.g. "baseline"
  }
): Promise<PromptResult>

interface PromptResult {
  slug: string;
  version: number;
  tag: string | null;
  text: string;             // interpolated ready-to-use prompt
  modelHints: string[];     // suggested model IDs from prompt metadata
  cachedAt: string | null;  // ISO 8601 if served from cache
}
```

* **Behavior:**
  1. If `tag` or `version` is provided, fetches that specific revision. Otherwise fetches the active stable version.
  2. Cache key is `(slug, tag ?? 'active', version ?? 0)`. Cache TTL respects `cacheMaxAge`.
  3. Injects `variables` into the template (missing variables replaced with empty string; extra variables ignored). If a required variable is absent, throws `LexioVariableInterpolationError`.
  4. Returns `PromptResult` including version and tag metadata for auditability.

---

#### `runTests(config)`
* **Description:** Executes a sequence of prompts against one or more models and collects structured results. Performs an entitlement check before any invocation. The caller's plan and BYOK status determine which models are accessible.
* **Endpoint:** `POST https://api.lexio.dev/functions/v1/run-tests`
* **Signature:**

```typescript
runTests(config: RunTestsConfig): Promise<TestRunResult>

interface RunTestsConfig {
  prompts: Array<{
    slug: string;
    tag?: string;
    version?: number;
    variables?: Record<string, string>;
  }>;
  models: string[];             // model IDs e.g. ["gpt-4o", "claude-sonnet-4-6"]
  evaluator?: boolean;          // run LLM-as-evaluator on each output (default: false)
  referenceAnswer?: string;     // optional reference for evaluator scoring
  async?: boolean;              // submit as async job (default: false)
  idempotencyKey?: string;      // optional idempotency-key for safe retries
  asyncWebhookUrl?: string;     // optional webhook to notify on completion
  maxEstimatedCostUsd?: number; // optional abort threshold for estimated cost
  maxConcurrency?: number;      // optional per-run concurrency limit for parallel model calls
}

interface TestRunResult {
  runId: string;
  status: 'complete' | 'queued';
  entitlement: EntitlementStatus;
  results: Array<{
    promptSlug: string;
    promptVersion: number;
    promptTag: string | null;
    modelId: string;
    output: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    latencyMs: number;
    evaluatorScore: EvaluatorResult | null;  // populated if evaluator: true
  }>;
}
```

* **Behavior:**
  1. Calls `checkEntitlement()` internally. If quota is exceeded and BYOK is not configured, throws `LexioQuotaExceededError` with the entitlement payload attached.
  2. For each `(prompt, model)` pair, fetches the prompt (using cache if enabled) and invokes the model.
  3. If `evaluator: true`, each output is scored by the LLM evaluator and `evaluatorScore` is populated.
  4. If `async: true`, returns immediately with `status: 'queued'` and a `runId`. Use `getResult(runId)` to poll. Optionally, if `asyncWebhookUrl` is present, the server will POST a signed callback to the webhook on completion.
  5. If `idempotencyKey` is provided, the server treats the request as idempotent and deduplicates repeated submissions bearing the same key.
  6. The SDK SHOULD compute an `estimatedCostUsd` preview before executing and, if `maxEstimatedCostUsd` is provided and exceeded, abort with `LexioCostExceededError`.
  7. The SDK MAY enforce `maxConcurrency` per run to avoid parallel blasts of model calls; otherwise callers are responsible for concurrency control.
  8. The SDK SHOULD expose `cancelRun(runId)` to request cancellation of a queued or running async job; cancellation is best-effort and the server returns the last-known partial results when available.
  5. Results are returned in the same order as the cartesian product of `prompts × models`.

---

#### `getResult(runId)`
* **Description:** Retrieves the result of an async `runTests` job or a previously submitted comparison.
* **Endpoint:** `GET https://api.lexio.dev/functions/v1/sdk-get-result`
* **Signature:**

```typescript
getResult(runId: string): Promise<TestRunResult | ComparisonResult>
```

* **Behavior:**
  1. Returns the current state of the job. If `status: 'queued'`, the caller should retry with backoff.
  2. SDK provides a convenience wrapper `waitForResult(runId, { pollIntervalMs?, timeoutMs?, signal? })` that polls until `status: 'complete'` or timeout; polling SHOULD support cancellation via AbortSignal (Node/Edge) or an equivalent mechanism.
  3. If the job was created with `asyncWebhookUrl`, the server will POST the final result to the webhook. The SDK's `waitForResult` wrapper MAY accept an option to validate webhook-signed results when available.
  4. The SDK exposes `cancelRun(runId)` to attempt cancellation of queued/running jobs; cancellation responses include the job state and any partial results.

---

#### `submitComparison(slug, variables, output, metadata)`
* **Description:** Submits an evaluation task asynchronously to Lexio.
* **Endpoint:** `POST https://api.lexio.dev/functions/v1/submit-comparison`
* **Behavior:**
    1. Sends the request payload.
    2. Returns a `ComparisonResponse` containing the tracking ID.

---

#### `listPrompts(options?)`
* **Description:** Retrieves a list of prompts available to the authenticated API key.
* **Endpoint:** `GET https://api.lexio.dev/functions/v1/sdk-list-prompts`
* **Signature:**

```typescript
listPrompts(options?: {
  tags?: string[];      // filter by one or more tags
  page?: number;
  pageSize?: number;
}): Promise<PaginatedList<PromptMetadata>>

interface PromptMetadata {
  slug: string;
  latestVersion: number;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}
```

---

#### `listComparisons(promptSlug, limit)`
* **Description:** Retrieves recent comparisons and their results for observability.
* **Endpoint:** `GET https://api.lexio.dev/functions/v1/sdk-list-comparisons`
* **Behavior:** Returns an array of recent comparison objects and scores.

---

#### `getQuotaStatus()`
* **Description:** Alias for `checkEntitlement()`. Returns token usage and rate limit status.
* **Endpoint:** `GET https://api.lexio.dev/functions/v1/check-quotas`

---

## 4. Runtime Implementations

### 4.1. Node.js / TypeScript (`@kenlexio/sdk`)
* **Environment:** Node.js 18+, Edge Runtime compatible (Cloudflare Workers, Vercel Edge).
* **HTTP Client:** Native `fetch` API.
* **Typing:** Fully typed with TypeScript. Generics can be used for variable shapes.
* **CLI entry point:** `lexio` binary registered in `package.json#bin`.

```typescript
import { LexioClient } from '@kenlexio/sdk';

const lexio = new LexioClient({ apiKey: process.env.LEXIO_API_KEY, cache: true });

// Fetch a tagged baseline prompt
const prompt = await lexio.getPrompt('onboarding-welcome', {
    tag: 'baseline',
    variables: { userName: 'Alice', tier: 'Pro' }
});
console.log(prompt.text); // "Hello Alice, welcome to the Pro tier!"
console.log(prompt.version); // 3

// Run tests across multiple models
const results = await lexio.runTests({
    prompts: [
        { slug: 'onboarding-welcome', tag: 'baseline', variables: { userName: 'Alice', tier: 'Pro' } },
        { slug: 'onboarding-welcome', tag: 'v2-candidate', variables: { userName: 'Alice', tier: 'Pro' } },
    ],
    models: ['gpt-4o', 'claude-sonnet-4-6'],
    evaluator: true,
});
console.log(results.results[0].evaluatorScore?.compositeScore);
```

### 4.2. Python (`lexio-sdk`)
* **Environment:** Python 3.8+
* **HTTP Client:** `httpx` (to support both synchronous and asynchronous usage).
* **Typing:** Type hints via `typing` module and `Pydantic` for data validation.
* **CLI entry point:** `lexio` console script registered in `pyproject.toml#scripts`.

```python
import os
from lexio import LexioClient, AsyncLexioClient

client = LexioClient(api_key=os.environ.get("LEXIO_API_KEY"), cache=True)

# Fetch a tagged baseline prompt
prompt = client.get_prompt("onboarding-welcome", tag="baseline", variables={
    "user_name": "Alice",
    "tier": "Pro"
})
print(prompt.text)
print(prompt.version)  # 3

# Run tests across multiple models
results = client.run_tests(
    prompts=[
        {"slug": "onboarding-welcome", "tag": "baseline", "variables": {"user_name": "Alice"}},
        {"slug": "onboarding-welcome", "tag": "v2-candidate", "variables": {"user_name": "Alice"}},
    ],
    models=["gpt-4o", "claude-sonnet-4-6"],
    evaluator=True,
)
for r in results.results:
    print(r.model_id, r.evaluator_score.composite_score)
```

---

## 5. Resilience: Retry, Backoff and Failure Modes

SDK network resilience MUST be configurable and safe for high-concurrency usage. The PRD's fixed 3-step delays are a baseline, but production SDKs MUST support a configurable exponential backoff with jitter and optional circuit-breaker semantics.

Recommended default behavior (configurable):

- **Parameters:** `maxRetries` (default: 3), `baseDelayMs` (default: 250), `factor` (default: 2), `maxDelayMs` (default: 2000), `jitter` (`none|full|partial`, default: `full`).
- **Delay calculation:** delay = min(maxDelayMs, baseDelayMs * factor^attempt) ± jitter. Jitter should be randomized to avoid synchronized retries.
- **Respect `Retry-After`:** If the server returns `Retry-After` and it is larger than the computed delay, respect `Retry-After` instead (unless the client is explicitly configured to override).
- **Circuit-breaker (optional):** SDK MAY provide an optional circuit-breaker that opens after N consecutive 429/5xx responses and rejects further attempts for a cooldown window. This protects caller resources and the API from retry storms.
- **Per-method application:** Backoff applies to all network-facing methods (`getPrompt`, `runTests`, `submitComparison`, `getResult`, `listPrompts`, `listComparisons`, `checkEntitlement`). Retries SHOULD only be performed for idempotent or safely-retryable operations or when an idempotency key is present for non-idempotent calls.

Failure handling:

- If retries are exhausted, throw `LexioRateLimitError` / `LexioNetworkError` with the last response and a `requestId` attached for troubleshooting.
- Provide hooks or events for observability (retry attempts, backoff delays, circuit-breaker state transitions).

---

## 6. Caching

The optional in-memory cache applies to `getPrompt` calls only. Cache key is the tuple `(slug, tag ?? 'active', version ?? 0)`.

| Scenario | Cache behavior |
|---|---|
| `getPrompt('foo')` | Keyed as `(foo, active, 0)` |
| `getPrompt('foo', { tag: 'baseline' })` | Keyed as `(foo, baseline, 0)` — separate entry |
| `getPrompt('foo', { version: 3 })` | Keyed as `(foo, active, 3)` — separate entry |
| `getPrompt('foo', { tag: 'baseline', version: 3 })` | Keyed as `(foo, baseline, 3)` |

Cache entries are evicted after `cacheMaxAge` seconds (default 300s). The cache is process-local (in-memory); no shared cache is provided. For distributed deployments, callers are expected to provide their own cache or rely on the API's own caching headers.

Pluggable cache interface:

- **Injectable adapter:** The SDK SHOULD expose a pluggable cache adapter interface so callers can provide process-local memory caches or distributed caches (Redis, Memcached). The default implementation is an in-memory LRU/TTL cache.
- **Server cache hints:** When available, SDKs SHOULD honor server `Cache-Control`, `ETag`, and `Last-Modified` headers for more accurate cache lifetimes and conditional requests (If-None-Match / If-Modified-Since).

Security note: cached prompts may contain sensitive placeholders (BYOK references); document recommendations for encrypting or scoping caches in multi-tenant or shared environments.

---

## 7. Error Handling

The SDKs expose standardized Error/Exception classes:

| Class | Trigger |
|---|---|
| `LexioAuthenticationError` | 401 Unauthorized |
| `LexioRateLimitError` | 429 Too Many Requests, after retries exhausted |
| `LexioQuotaExceededError` | Quota depleted and no BYOK configured; includes `EntitlementStatus` payload |
| `LexioPromptNotFoundError` | 404 Not Found for slug/version/tag |
| `LexioVariableInterpolationError` | Required template variable missing at interpolation time |
| `LexioNetworkError` | Timeouts, DNS failures |
| `LexioEntitlementError` | Plan does not permit the requested operation (e.g., BYOK on Free tier) |

Error payload shape (recommended):

All error responses SHOULD include a stable, machine-readable payload with these fields where applicable:

```
{
  "error": {
    "code": "LEXIO_QUOTA_EXCEEDED",   // stable string code
    "message": "Human readable message",
    "requestId": "req_abc123",        // server-side request id for support
    "details": { /* optional structured details */ }
  }
}
```

SDK exception objects MUST surface `code` and `requestId` where present and attach the raw server payload (for troubleshooting and programmatic handling).

---

## 8. CLI

Both the TypeScript and Python packages ship a `lexio` CLI binary. Auth is resolved from `LEXIO_API_KEY` env var or a stored credential written by `lexio login`.

### 8.1. Commands

#### `lexio login`
Prompts for an API key and stores it in `~/.lexio/credentials` (mode 600).

#### `lexio status`
Prints plan tier, org/team membership, BYOK status, and remaining quota.

```
Plan:         team
Org:          acme-corp
Team:         platform-eng
BYOK:         enabled
Remaining:    48,200,000 tokens
Resets:       2026-07-01T00:00:00Z
```

#### `lexio get-prompt <slug> [options]`
Fetches and prints an interpolated prompt.

```
Options:
  --tag <tag>              Fetch by named tag
  --version <n>            Fetch by version number
  --var <key=value>        Variable substitution (repeatable)
  --json                   Output raw JSON instead of plain text
```

#### `lexio list-prompts [options]`
Lists all prompts available to the API key.

```
Options:
  --tag <tag>              Filter by tag (repeatable)
  --json                   Output raw JSON
```

#### `lexio run-tests [options]`
Runs a test sequence defined in a config file or inline flags against one or more models.

```
Options:
  --config <file>          Path to JSON/YAML test config file
  --prompt <slug>          Prompt slug (repeatable; combined with --model forms the matrix)
  --tag <tag>              Tag to use for all --prompt entries
  --model <model-id>       Model ID to test against (repeatable)
  --evaluator              Enable LLM-as-evaluator scoring
  --reference <text>       Reference answer for evaluator
  --async                  Submit as async job and print runId
  --wait                   Block until async job completes (implies --async)
  --output <file>          Write results JSON to file
  --format table|json      Output format (default: table)
```

Example:
```bash
lexio run-tests \
  --prompt onboarding-welcome --tag baseline \
  --prompt onboarding-welcome --tag v2-candidate \
  --model gpt-4o --model claude-sonnet-4-6 \
  --evaluator \
  --format table
```

Output (table):
```
PROMPT SLUG          TAG           MODEL                SCORE   TOKENS   COST
onboarding-welcome   baseline      gpt-4o               0.84    312      $0.0012
onboarding-welcome   baseline      claude-sonnet-4-6    0.91    298      $0.0009
onboarding-welcome   v2-candidate  gpt-4o               0.87    305      $0.0011
onboarding-welcome   v2-candidate  claude-sonnet-4-6    0.93    289      $0.0008
```

#### `lexio get-result <runId>`
Polls and prints the result of an async `run-tests` job.

```
Options:
  --wait                   Block until complete
  --timeout <seconds>      Max wait time (default: 120)
  --format table|json
```

#### `lexio list-comparisons [options]`
Lists recent comparisons for observability.

```
Options:
  --prompt <slug>
  --limit <n>
  --json
```

### 8.2. Config File Format (`--config`)

```json
{
  "prompts": [
    { "slug": "onboarding-welcome", "tag": "baseline", "variables": { "userName": "Alice" } },
    { "slug": "onboarding-welcome", "tag": "v2-candidate", "variables": { "userName": "Alice" } }
  ],
  "models": ["gpt-4o", "claude-sonnet-4-6"],
  "evaluator": true,
  "referenceAnswer": "Hello Alice, welcome!"
}
```

### 8.3. Exit Codes

| Code | Meaning |
|---|---|
| 0 | Success |
| 1 | General error |
| 2 | Authentication / entitlement failure |
| 3 | Quota exceeded |
| 4 | Prompt not found |
| 5 | Timeout waiting for async result |

---

## 3.3. Regression & CI/CD Layer (`LexioRegressionClient`)

A separate, self-contained client class for CI/CD quality gates. Lives in its own module (`sdk/src/regression.ts` / `sdk/python/lexio/regression.py`) and has zero dependency on `LexioClient`. Uses the same `x-api-key` authentication.

**Backend endpoint:** `POST /functions/v1/prompt-regression`

The endpoint resolves both the `stable` (baseline) and the candidate version of a prompt, runs every test case through both versions against the chosen model, scores all outputs with the LLM judge, and returns an aggregated pass/fail verdict. Fully synchronous — no QStash involvement. Stateless — no DB writes. Maximum 20 test cases per call.

### Types

```typescript
interface RegressionTestCase {
  inputs?: Record<string, string>;   // variable values for the prompt template
  referenceAnswer?: string;           // optional golden answer for the judge
}

interface RegressionResult {
  passed: boolean;
  promptSlug: string;
  baselineVersion: number;
  candidateVersion: number;
  baselineScore: number;   // 0–1 normalised
  candidateScore: number;  // 0–1 normalised
  delta: number;           // candidateScore − baselineScore
  threshold: number;
  results: RegressionCaseResult[];
}

interface RegressionCaseResult {
  inputs: Record<string, string>;
  baselineOutput: string;
  candidateOutput: string;
  baselineScore: number;
  candidateScore: number;
  delta: number;
}

// Tollgate — multi-prompt deployment gate
interface TollgatePromptSpec {
  slug: string;
  candidateLabel?: string;
  candidateVersion?: number;
  testCases: RegressionTestCase[];
  evalCriteria?: Array<{ name: string; description?: string }>;
}

interface TollgateResult {
  passed: boolean;            // true only when ALL prompts pass
  environment?: string;
  passedCount: number;
  failedCount: number;
  summary: string;            // "1 of 2 prompts failed regression check (staging)."
  results: TollgatePromptResult[];
}

// PR commit check
interface PRCommitResult extends RegressionResult {
  prNumber: number;
  candidateLabel: string;     // "pr-42"
  statusLine: string;         // "✓ PASS my-prompt: +2.3% vs stable (v3)"
}
```

### Methods

#### `checkRegression(options)`

Core primitive. Runs one prompt's stable baseline against a candidate and returns a detailed pass/fail with per-case breakdown.

```typescript
const result = await client.checkRegression({
  promptSlug: 'customer-support',
  candidateLabel: 'v2-candidate',   // OR candidateVersion: 5
  testCases: [
    { inputs: { name: 'Alice' }, referenceAnswer: 'Acknowledge and escalate.' },
  ],
  evalCriteria: [
    { name: 'helpfulness' },
    { name: 'tone', description: 'Is the tone empathetic?' },
  ],
  modelId: 'claude-haiku-4-5-20251001',
  threshold: 0,        // candidate must match or beat baseline
});

if (!result.passed) process.exit(1);
```

**Default `evalCriteria`:** `[{ name: "quality", description: "Overall quality, accuracy, and helpfulness" }]` — used when no criteria are specified.

**Default `threshold`:** `0` — zero regression tolerance.

---

#### `checkPRCommit(options)`

Wrapper designed for PR webhook scripts. Automatically forms `candidateLabel = pr-<prNumber>`. Default threshold is `-0.05` (5 % slack, appropriate for work-in-progress). Returns `statusLine` — a single string ready to log or set as a GitHub commit status description.

```typescript
const result = await client.checkPRCommit({
  promptSlug: 'customer-support',
  prNumber: 42,
  testCases: [...],
});
console.log(result.statusLine);
// "✓ PASS customer-support: +2.3% vs stable (v3)"
// "✗ FAIL customer-support: -6.1% vs stable (v3) — threshold: -5.0%"
process.exit(result.passed ? 0 : 1);
```

---

#### `checkPipelineTollgate(options)`

Deployment gate. Checks multiple prompts. Runs them in parallel (TypeScript / Python async) or sequentially (Python sync). Never throws on individual prompt failures — collects all results and returns a complete report. Default threshold is `0` (zero tolerance for production deploys).

```typescript
const gate = await client.checkPipelineTollgate({
  environment: 'staging',
  threshold: 0,
  prompts: [
    { slug: 'support-prompt', candidateLabel: 'staging', testCases: [...] },
    { slug: 'summary-prompt', candidateLabel: 'staging', testCases: [...] },
  ],
});
console.log(gate.summary);
// "All 2 prompts passed regression check (staging)."
// "1 of 2 prompts failed regression check (staging)."
if (!gate.passed) process.exit(1);
```

### Threshold guide

| Context | Recommended threshold | Rationale |
|---|---|---|
| PR commit check | `-0.05` (default) | 5 % slack for WIP |
| Staging deployment | `0` | No regression allowed |
| Production deployment | `0` or `+0.02` | Require improvement or parity |
| Hotfix fast-lane | `-0.10` | Emergency tolerance |

### Python availability

All three methods available on both `LexioRegressionClient` (sync) and `AsyncLexioRegressionClient` (async via `asyncio.gather` for the tollgate).

---

## 9. Repo Structure

```
/sdk/typescript/          @kenlexio/sdk npm package
  src/
    client.ts             LexioClient class
    cli.ts                CLI entry point (bin/lexio)
    types.ts              Shared TypeScript interfaces
    cache.ts              In-memory cache
    errors.ts             Error classes
  package.json
  tsconfig.json

/sdk/python/              lexio-sdk PyPI package
  lexio/
    client.py             LexioClient / AsyncLexioClient
    cli.py                CLI entry point (console_scripts: lexio)
    models.py             Pydantic models
    cache.py              In-memory cache
    errors.py             Exception classes
  pyproject.toml
```

## 10. Telemetry & Logging

- **Events & hooks:** SDKs SHOULD provide optional hooks or callbacks for telemetry events such as `request:start`, `request:retry`, `request:success`, `request:failure`, `entitlement:refresh`, and `run:complete`.
- **Minimal data:** By default, telemetry should be opt-in and only emit non-sensitive metadata (latencyMs, statusCode, errorCode, requestId, tokenUsageEstimate). Do not transmit prompt text or sensitive variables without explicit opt-in.
- **Integrations:** Provide easy integrations for common metrics backends (Prometheus, StatsD) via adapters or callbacks.

## 11. Billing & Cost Estimation

- **Cost estimation:** `estimatedCostUsd` MUST document the model-specific pricing basis (tokens × rate), currency, rounding rules, and whether BYOK model invocations are included in org billing or bypassed.
- **Preflight checks:** SDK SHOULD expose a `predictCost(config)` helper that returns a conservative estimate before running large jobs.
- **Abort thresholds:** Support `maxEstimatedCostUsd` (see `runTests`) so callers can abort runs that exceed budget thresholds.

## 12. Concurrency Controls

- **Client-side limiter:** SDKs SHOULD expose `maxConcurrency` configuration and an internal semaphore to limit parallel model invocations per-process. For distributed systems, recommend integrating with a shared queue or job orchestration system.
- **Safe defaults:** Recommend conservative defaults (e.g., `maxConcurrency: 4`) and allow callers to increase based on entitlement and environment.

## 13. Tests & CI

- **Contract tests:** Generate SDK tests from the OpenAPI spec (or JSON schema) to validate request/response shapes.
- **Integration tests:** Add end-to-end tests that exercise `runTests` and `submitComparison` against a mocked API and against a staging Lexio API to validate rate-limit and backoff behavior.
- **Fuzz tests:** Include tests for prompt interpolation edge-cases and template injection attempts.

## 14. Packaging & Runtime Guidance

- **Node builds:** Provide ESM and CJS bundles; keep runtime dependencies minimal for Edge compatibility. Document polyfills required for older runtimes.
- **Python builds:** Support both sync and async clients (`httpx`) and make Pydantic models available for validation.
- **Edge caveats:** Document AbortController usage, short default timeouts, and small bundle recommendations for Edge Runtimes.

## 15. Prioritized Action Items

P0 (next sprint):

- Publish an OpenAPI spec for all endpoints and generate SDK types.
- Add configurable retry/backoff with jitter, respect `Retry-After`, and surface retry events.
- Implement machine-readable error payloads (`code`, `requestId`) and attach to exceptions.
- Add cached `checkEntitlement()` with `invalidateEntitlement()` and documented TTL.

P1:

- Add idempotency-key support and webhook-based async completion plus `cancelRun(runId)`.
- Provide a pluggable cache adapter and a reference Redis adapter.
- Add client-side concurrency limiter and `maxConcurrency` config.

P2:

- Generate SDK artifacts from OpenAPI, add contract tests to CI, and add integration/fuzz tests.
- Improve CLI to use OS-native credential stores and support JSON output for scripting.

