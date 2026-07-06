# Lexio SDK

Official SDK for the [Lexio](https://lexio.dev) prompt management platform. Available for **TypeScript/Node.js** and **Python**.

Lexio lets you store, version, and evaluate LLM prompts. The SDK gives you programmatic access to everything: fetching prompts at runtime, running A/B comparisons, scoring outputs with an LLM judge, and blocking CI/CD pipelines when a prompt regresses.

---

## Table of Contents

- [Installation](#installation)
- [Authentication](#authentication)
- [Core Client — `LexioClient`](#core-client--lexioclient)
  - [Fetch a prompt](#fetch-a-prompt)
  - [List prompts](#list-prompts)
  - [Prompt management](#prompt-management)
  - [Version management](#version-management)
  - [Invocation analytics](#invocation-analytics)
  - [Run tests (sync)](#run-tests-sync)
  - [Run tests (async)](#run-tests-async)
  - [Submit a comparison](#submit-a-comparison)
  - [List comparisons](#list-comparisons)
  - [Quota and entitlement](#quota-and-entitlement)
- [Regression Client — `LexioRegressionClient`](#regression-client--lexioregressionclient)
  - [Check regression (core)](#check-regression-core)
  - [PR commit check](#pr-commit-check)
  - [Pipeline tollgate](#pipeline-tollgate)
- [Error handling](#error-handling)
- [Python async client](#python-async-client)
- [CI/CD integration examples](#cicd-integration-examples)

---

## Installation

### TypeScript / Node.js

```bash
npm install @kenlexio/sdk
# or
pnpm add @kenlexio/sdk
```

Requires Node.js ≥ 18. The package ships as ESM with a CommonJS fallback and full TypeScript types.

### Python

```bash
pip install lexio-sdk
```

Requires Python ≥ 3.11. The package depends only on `httpx`.

---

## Authentication

All requests are authenticated with a Lexio API key. Create one in the [Lexio dashboard](https://app.lexio.dev) under **Settings → API Keys**.

The recommended approach is to set the `LEXIO_API_KEY` environment variable — the client picks it up automatically:

```bash
export LEXIO_API_KEY="lx_live_..."
```

Or pass it explicitly:

```ts
// TypeScript
const client = new LexioClient({ apiKey: 'lx_live_...' });
```

```python
# Python
client = LexioClient(api_key="lx_live_...")
```

---

## Core Client — `LexioClient`

The core client handles prompt retrieval, A/B comparisons, and usage tracking.

```ts
// TypeScript
import { LexioClient } from '@kenlexio/sdk';
const client = new LexioClient();
```

```python
# Python
from lexio import LexioClient
client = LexioClient()
```

---

### Fetch a prompt

Retrieve the active stable version of a prompt and interpolate variables into the template. Results are cached in-memory for 60 seconds to reduce latency in high-throughput applications.

**TypeScript**
```ts
const prompt = await client.getPrompt('customer-support', {
  customer_name: 'Alice',
  issue: 'My order has not arrived',
});

console.log(prompt.text);
// "You are a support agent. Help Alice with: My order has not arrived"

console.log(prompt.versionNumber); // 3
console.log(prompt.label);         // "stable"
```

**Python**
```python
prompt = client.get_prompt(
    "customer-support",
    variables={"customer_name": "Alice", "issue": "My order has not arrived"},
)

print(prompt.text)
# "You are a support agent. Help Alice with: My order has not arrived"
print(prompt.version)  # 3
```

**Fetch by tag or version number**

```ts
// TypeScript — fetch a specific tagged version
const draft = await client.getPrompt('customer-support', {}, 'v2-candidate');

// fetch by label
const staging = await client.getPrompt('customer-support', {}, 'staging');
```

```python
# Python
draft = client.get_prompt("customer-support", tag="v2-candidate")
pinned = client.get_prompt("customer-support", version=5)
```

**Cache configuration**

```ts
// TypeScript — extend TTL to 5 minutes or disable caching entirely
const client = new LexioClient({ cache: true, cacheTtlMs: 300_000 });
const noCache = new LexioClient({ cache: false });
```

```python
# Python — cache is off by default; enable with a custom TTL (seconds)
client = LexioClient(cache=True, cache_max_age=300)
```

---

### List prompts

```ts
// TypeScript
const prompts = await client.listPrompts();
// [{ promptId, slug, name, description, tags, createdAt }, ...]

// filter by tag
const support = await client.listPrompts({ tags: ['support', 'v2'] });

// paginate
const page2 = await client.listPrompts({ limit: 20, offset: 20 });
```

```python
# Python
result = client.list_prompts()
for p in result.data:
    print(p.slug, p.latest_version)

# filter and paginate
result = client.list_prompts(tags=["support"], page=2, page_size=20)
print(result.total)  # total count across all pages
```

---

### Prompt management

Create, update, and delete prompts programmatically. These operations require a **write-scoped API key** — a read-only key returns `403`.

**TypeScript**
```ts
// Create a prompt
const { promptId } = await client.createPrompt({
  slug: 'order-summary',
  name: 'Order Summary',
  description: 'Summarises a customer order',
  tags: ['orders', 'support'],
});

// Update metadata
await client.updatePrompt(promptId, {
  name: 'Order Summary v2',
  tags: ['orders'],
});

// Soft-delete (recoverable from the dashboard)
await client.deletePrompt(promptId);
```

**Python** *(Python SDK — these methods are coming in a future release)*
```python
# REST equivalent for now
import httpx

headers = {"x-api-key": "lx_...", "Content-Type": "application/json"}

r = httpx.post("https://api.lexio.studio/sdk/prompts", headers=headers, json={
    "slug": "order-summary",
    "name": "Order Summary",
})
prompt_id = r.json()["id"]
```

---

### Version management

Every prompt can have multiple versions. Templates are vault-encrypted on write — the template text is immutable after creation. Only the `label` can be updated.

**TypeScript**
```ts
// Create a version
const { versionId } = await client.createVersion(promptId, {
  template: 'Summarise order {{order_id}} in two sentences for {{customer_name}}.',
  label: 'stable',
  variableSchema: {
    order_id:      { type: 'string', required: true },
    customer_name: { type: 'string', required: true },
  },
});

// List versions
const versions = await client.listVersions(promptId);
// [{ versionId, versionNumber, label, isStable, createdAt }, ...]

// Relabel a version (e.g. promote to stable)
await client.updateVersion(promptId, versionId, { label: 'stable' });

// Remove a version permanently
await client.deleteVersion(promptId, versionId);
```

**Variable schema shape**

```ts
{
  variableSchema: {
    customer_name: { type: 'string', required: true },
    order_count:   { type: 'number', required: false, default_value: '0' },
  }
}
```

Supported types: `string`, `number`, `boolean`.

---

### Invocation analytics

Every `getPrompt` call is logged server-side as a background task with zero added latency. Query the log with pagination, slug filtering, and date range.

**TypeScript**
```ts
// Last 20 invocations
const page = await client.listInvocations();
console.log(`${page.total} total calls`);

for (const r of page.data) {
  console.log(`${r.createdAt}  ${r.slug}  ${r.latencyMs}ms  ${r.statusCode}`);
}

// Filter by prompt slug and date range
const filtered = await client.listInvocations({
  slug: 'customer-support',
  from: '2026-06-01T00:00:00Z',
  to:   '2026-06-30T23:59:59Z',
  page: 1,
  pageSize: 100,
});

console.log(filtered.page, filtered.pageSize, filtered.total);
```

**Response shape**

```ts
interface InvocationsPage {
  data: Array<{
    id: string;
    slug: string | null;
    label: string | null;
    latencyMs: number | null;
    statusCode: number;
    createdAt: string;
  }>;
  total: number;
  page: number;
  pageSize: number;
}
```

---

### Run tests (sync)

Run one or more prompts against one or more models and get results back immediately. Suitable for up to 4 total invocations (prompt × model). Larger batches are automatically queued — see [Run tests (async)](#run-tests-async).

**TypeScript**
```ts
import { LexioClient } from '@kenlexio/sdk';

const client = new LexioClient();
const result = await client.runTests({
  promptVersionId: 'pv_abc123',
  modelIds: ['claude-haiku-4-5-20251001', 'gpt-4o-mini'],
});

for (const r of result.results) {
  console.log(`${r.modelId}: ${r.outputText}`);
  console.log(`Score: ${r.compositeScore ?? 'not scored'}`);
}
```

**Python — with LLM-as-judge scoring**
```python
from lexio import LexioClient, RunTestsConfig, PromptEntry

client = LexioClient()

result = client.run_tests(RunTestsConfig(
    prompts=[
        PromptEntry(slug="customer-support", variables={"customer_name": "Bob"}),
        PromptEntry(slug="customer-support", tag="v2-candidate", variables={"customer_name": "Bob"}),
    ],
    models=["claude-haiku-4-5-20251001"],
    evaluator=True,
    reference_answer="Greet the customer warmly and offer to help.",
))

for r in result.results:
    score = r.evaluator_score.composite_score if r.evaluator_score else None
    print(f"{r.prompt_tag or 'stable'}: {score:.2f}" if score else f"{r.prompt_tag}: no score")
```

---

### Run tests (async)

For large batches (> 4 total invocations), trigger an async run and poll for results.

**TypeScript**
```ts
// Fire and forget — returns immediately with a run ID
const pending = await client.runTests({
  promptVersionId: 'pv_abc123',
  modelIds: ['claude-sonnet-4-6', 'gpt-4o', 'gemini-pro'],
  async: true,
});

console.log(pending.runId, pending.status); // "run_xyz", "pending"

// Poll until complete (polls every 2 s, times out after 120 s)
const done = await client.waitForResult(pending.runId);
console.log(done.status); // "complete"
```

**Python**
```python
pending = client.run_tests(RunTestsConfig(
    prompts=[PromptEntry(slug="my-prompt")],
    models=["claude-sonnet-4-6", "gpt-4o", "gemini-pro"],
    async_mode=True,
))

# Poll with custom interval and timeout
result = client.wait_for_result(pending.run_id, poll_interval=3.0, timeout=180.0)
print(result.status)  # "complete"
```

---

### Submit a comparison

Submit a one-off A/B comparison job and receive a tracking ID. Use this when you want to track a specific prompt version against multiple models and retrieve results later.

**TypeScript**
```ts
const comparison = await client.submitComparison({
  promptVersionId: 'pv_abc123',
  variableValues: { customer_name: 'Alice' },
  modelIds: ['claude-haiku-4-5-20251001', 'gpt-4o-mini'],
});

console.log(comparison.comparisonId); // "cmp_xyz"
console.log(comparison.status);       // "pending"
```

**Python**
```python
comparison = client.submit_comparison(
    prompt_version_id="pv_abc123",
    variable_values={"customer_name": "Alice"},
    model_ids=["claude-haiku-4-5-20251001", "gpt-4o-mini"],
)
print(comparison.comparison_id)  # "cmp_xyz"
```

---

### List comparisons

Retrieve recent comparisons and their scored results — useful for observability dashboards and auditing.

**TypeScript**
```ts
const comparisons = await client.listComparisons({ promptSlug: 'customer-support', limit: 10 });

for (const c of comparisons) {
  console.log(c.comparisonId, c.status, c.completedAt);
  for (const r of c.results) {
    console.log(`  ${r.modelId}: score=${r.compositeScore}, cost=$${r.costUsd}`);
  }
}
```

**Python**
```python
comparisons = client.list_comparisons(prompt_slug="customer-support", limit=10)
for c in comparisons:
    print(c["id"], c["status"])
```

---

### Quota and entitlement

Check your organisation's current plan, token usage, and rate-limit headroom.

**TypeScript**
```ts
const quota = await client.getQuotaStatus();
console.log(quota.plan);                       // "pro"
console.log(quota.tokensUsedThisMonth);        // 1_450_000
console.log(quota.monthlyTokenLimit);          // 10_000_000
console.log(quota.requestsRemainingThisMinute); // 58
```

**Python**
```python
status = client.check_entitlement()
print(status.plan)             # "pro"
print(status.remaining_tokens) # 8_550_000
print(status.byok_enabled)     # True
```

---

## Regression Client — `LexioRegressionClient`

The regression client is a separate, self-contained layer for CI/CD quality gates. It calls the `/prompt-regression` endpoint, which runs both the stable baseline and a candidate version against your test cases, scores each output with the LLM judge, and returns a normalised pass/fail verdict.

```ts
// TypeScript
import { LexioRegressionClient } from '@kenlexio/sdk';
const client = new LexioRegressionClient();
```

```python
# Python
from lexio import LexioRegressionClient
client = LexioRegressionClient()
```

Scores are normalised to **0–1** (1 being perfect). `delta` is always `candidateScore − baselineScore` — negative means the candidate regressed.

---

### Check regression (core)

The fundamental building block. Provide a prompt slug, a way to identify the candidate version, and a list of test cases. The API runs both versions, scores them, and tells you whether the candidate is safe to ship.

**TypeScript**
```ts
import { LexioRegressionClient } from '@kenlexio/sdk';

const client = new LexioRegressionClient();

const result = await client.checkRegression({
  promptSlug: 'customer-support',
  candidateLabel: 'v2-candidate',    // label on the version under test
  testCases: [
    {
      inputs: { customer_name: 'Alice', issue: 'Late delivery' },
      referenceAnswer: 'Apologise and offer to track the shipment.',
    },
    {
      inputs: { customer_name: 'Bob', issue: 'Wrong item received' },
      referenceAnswer: 'Apologise and arrange a replacement.',
    },
  ],
  evalCriteria: [
    { name: 'helpfulness', description: 'Does the response directly address the customer issue?' },
    { name: 'tone',        description: 'Is the tone empathetic and professional?' },
  ],
  threshold: 0,    // candidate must match or beat the stable baseline
});

console.log(result.passed);           // true / false
console.log(result.baselineVersion);  // 3
console.log(result.candidateVersion); // 4
console.log(result.baselineScore);    // 0.84
console.log(result.candidateScore);   // 0.87
console.log(result.delta);            // +0.03 (3% improvement)

// Per-test-case breakdown
for (const r of result.results) {
  const arrow = r.delta >= 0 ? '↑' : '↓';
  console.log(`  ${JSON.stringify(r.inputs)}: ${arrow} ${(r.delta * 100).toFixed(1)}%`);
  console.log(`    baseline: "${r.baselineOutput.slice(0, 80)}"`);
  console.log(`    candidate: "${r.candidateOutput.slice(0, 80)}"`);
}

if (!result.passed) process.exit(1);
```

**Python**
```python
from lexio import LexioRegressionClient, RegressionTestCase

client = LexioRegressionClient()

result = client.check_regression(
    "customer-support",
    candidate_label="v2-candidate",
    test_cases=[
        RegressionTestCase(
            inputs={"customer_name": "Alice", "issue": "Late delivery"},
            reference_answer="Apologise and offer to track the shipment.",
        ),
        RegressionTestCase(
            inputs={"customer_name": "Bob", "issue": "Wrong item received"},
            reference_answer="Apologise and arrange a replacement.",
        ),
    ],
    eval_criteria=[
        {"name": "helpfulness", "description": "Does the response address the issue?"},
        {"name": "tone",        "description": "Is the tone empathetic and professional?"},
    ],
    threshold=0.0,
)

print(f"Passed: {result.passed}")
print(f"Baseline v{result.baseline_version}: {result.baseline_score:.1%}")
print(f"Candidate v{result.candidate_version}: {result.candidate_score:.1%}")
print(f"Delta: {result.delta:+.1%}")

for r in result.results:
    arrow = "↑" if r.delta >= 0 else "↓"
    print(f"  {r.inputs}: {arrow} {r.delta:+.1%}")

if not result.passed:
    raise SystemExit(1)
```

**Identify the candidate by version number instead of label**

```ts
// TypeScript
const result = await client.checkRegression({
  promptSlug: 'customer-support',
  candidateVersion: 5,             // exact version number
  testCases: [...],
});
```

```python
# Python
result = client.check_regression(
    "customer-support",
    candidate_version=5,
    test_cases=[...],
)
```

**Tolerance — allow a small regression**

```ts
// TypeScript — tolerate up to 5% regression
const result = await client.checkRegression({
  promptSlug: 'customer-support',
  candidateLabel: 'v2-candidate',
  testCases: [...],
  threshold: -0.05,
});
```

```python
# Python
result = client.check_regression(
    "customer-support",
    candidate_label="v2-candidate",
    test_cases=[...],
    threshold=-0.05,   # -5% tolerance
)
```

---

### PR commit check

Designed for PR webhook scripts. Automatically forms `candidateLabel = pr-<prNumber>` so the version tagging convention is enforced consistently. Defaults to a 5 % tolerance (tighter than production but lenient enough for work-in-progress).

Returns `statusLine` — a single string you can print to logs, post to Slack, or set as a GitHub commit status description.

**TypeScript**
```ts
import { LexioRegressionClient } from '@kenlexio/sdk';

const client = new LexioRegressionClient();
const prNumber = parseInt(process.env.PR_NUMBER!, 10);

const result = await client.checkPRCommit({
  promptSlug: 'customer-support',
  prNumber,                  // candidateLabel will be "pr-42"
  testCases: [
    { inputs: { customer_name: 'Alice', issue: 'Late delivery' } },
    { inputs: { customer_name: 'Bob',   issue: 'Wrong item' } },
  ],
  threshold: -0.05,          // 5% slack (default)
});

console.log(result.statusLine);
// ✓ PASS customer-support: +2.3% vs stable (v3)
// or:
// ✗ FAIL customer-support: -6.1% vs stable (v3) — threshold: -5.0%

console.log(result.candidateLabel); // "pr-42"
console.log(result.prNumber);       // 42

if (!result.passed) process.exit(1);
```

**Python**
```python
import os, sys
from lexio import LexioRegressionClient, RegressionTestCase

client = LexioRegressionClient()
pr_number = int(os.environ["PR_NUMBER"])

result = client.check_pr_commit(
    "customer-support",
    pr_number=pr_number,
    test_cases=[
        RegressionTestCase(inputs={"customer_name": "Alice", "issue": "Late delivery"}),
        RegressionTestCase(inputs={"customer_name": "Bob",   "issue": "Wrong item"}),
    ],
)

print(result.status_line)
# ✓ PASS customer-support: +2.3% vs stable (v3)

if not result.passed:
    sys.exit(1)
```

**Wiring up in a GitHub Actions step**

```yaml
# .github/workflows/prompt-ci.yml
- name: Check prompt regression
  env:
    LEXIO_API_KEY: ${{ secrets.LEXIO_API_KEY }}
    PR_NUMBER: ${{ github.event.number }}
  run: node scripts/check-regression.js
```

```js
// scripts/check-regression.js
import { LexioRegressionClient } from '@kenlexio/sdk';

const client = new LexioRegressionClient();
const result = await client.checkPRCommit({
  promptSlug: 'customer-support',
  prNumber: parseInt(process.env.PR_NUMBER, 10),
  testCases: [
    { inputs: { customer_name: 'Alice', issue: 'Late delivery' } },
  ],
});

console.log(result.statusLine);
process.exit(result.passed ? 0 : 1);
```

---

### Pipeline tollgate

Gates a deployment by checking **multiple prompts in parallel**. Every prompt must pass for `result.passed` to be `true`. Individual failures are collected rather than thrown, so you always get a complete picture of which prompts regressed.

Defaults to `threshold: 0` — zero regression tolerance for production deployments.

**TypeScript**
```ts
import { LexioRegressionClient } from '@kenlexio/sdk';

const client = new LexioRegressionClient();

const gate = await client.checkPipelineTollgate({
  environment: 'staging',
  modelId: 'claude-haiku-4-5-20251001',
  threshold: 0,              // zero tolerance (default)
  prompts: [
    {
      slug: 'customer-support',
      candidateLabel: 'staging',
      testCases: [
        { inputs: { customer_name: 'Alice', issue: 'Late delivery' } },
        { inputs: { customer_name: 'Bob',   issue: 'Wrong item' } },
      ],
    },
    {
      slug: 'order-summary',
      candidateLabel: 'staging',
      testCases: [
        { inputs: { order_id: 'ORD-001' }, referenceAnswer: 'Shipped on Jan 5.' },
      ],
      evalCriteria: [{ name: 'accuracy', description: 'Are all order details correct?' }],
    },
  ],
});

console.log(gate.passed);      // false
console.log(gate.passedCount); // 1
console.log(gate.failedCount); // 1
console.log(gate.summary);
// "1 of 2 prompts failed regression check (staging)."

// Drill into per-prompt results
for (const r of gate.results) {
  const icon = r.passed ? '✓' : '✗';
  console.log(`${icon} ${r.slug}: delta=${(r.delta * 100).toFixed(1)}%`);
}

if (!gate.passed) {
  console.error(gate.summary);
  process.exit(1);
}
```

**Python**
```python
import sys
from lexio import LexioRegressionClient, RegressionTestCase, TollgatePromptSpec

client = LexioRegressionClient()

gate = client.check_pipeline_tollgate(
    prompts=[
        TollgatePromptSpec(
            slug="customer-support",
            candidate_label="staging",
            test_cases=[
                RegressionTestCase(inputs={"customer_name": "Alice", "issue": "Late delivery"}),
                RegressionTestCase(inputs={"customer_name": "Bob",   "issue": "Wrong item"}),
            ],
        ),
        TollgatePromptSpec(
            slug="order-summary",
            candidate_label="staging",
            test_cases=[
                RegressionTestCase(
                    inputs={"order_id": "ORD-001"},
                    reference_answer="Shipped on Jan 5.",
                ),
            ],
            eval_criteria=[{"name": "accuracy", "description": "Are all order details correct?"}],
        ),
    ],
    environment="staging",
    threshold=0.0,
)

print(gate.summary)
# "1 of 2 prompts failed regression check (staging)."

for r in gate.results:
    icon = "✓" if r.passed else "✗"
    print(f"{icon} {r.slug}: delta={r.delta:+.1%}")

if not gate.passed:
    sys.exit(gate.summary)
```

**Wiring up in a deployment script**

```yaml
# .github/workflows/deploy-staging.yml
- name: Prompt regression tollgate
  env:
    LEXIO_API_KEY: ${{ secrets.LEXIO_API_KEY }}
  run: node scripts/tollgate.js
  # The step fails the deploy if any prompt regresses
```

---

## Error handling

All errors extend `LexioError`. Catch them individually for precise handling:

| Error class | When it's thrown |
|---|---|
| `LexioAuthenticationError` | Invalid or missing API key |
| `LexioRateLimitError` | Rate limit hit after all retries; has `retryAfterMs` property |
| `LexioQuotaExceededError` | Monthly token quota exhausted |
| `LexioPromptNotFoundError` | Prompt slug not found or no stable version exists |
| `LexioNetworkError` | Network failure or unexpected API response |
| `LexioEntitlementError` | Feature not available on your current plan |
| `LexioVariableInterpolationError` | Required template variables not provided |

**TypeScript**
```ts
import {
  LexioClient,
  LexioAuthenticationError,
  LexioPromptNotFoundError,
  LexioRateLimitError,
  LexioQuotaExceededError,
} from '@kenlexio/sdk';

const client = new LexioClient();

try {
  const prompt = await client.getPrompt('customer-support', { customer_name: 'Alice' });
  console.log(prompt.text);
} catch (err) {
  if (err instanceof LexioAuthenticationError) {
    console.error('Check your LEXIO_API_KEY.');
  } else if (err instanceof LexioPromptNotFoundError) {
    console.error(`Prompt not found: ${err.slug}`);
  } else if (err instanceof LexioRateLimitError) {
    console.error(`Rate limited. Retry after ${err.retryAfterMs}ms.`);
  } else if (err instanceof LexioQuotaExceededError) {
    console.error('Monthly token quota exceeded. Upgrade your plan.');
  } else {
    throw err;
  }
}
```

**Python**
```python
from lexio import (
    LexioClient,
    LexioAuthenticationError,
    LexioPromptNotFoundError,
    LexioRateLimitError,
    LexioQuotaExceededError,
    LexioVariableInterpolationError,
)

client = LexioClient()

try:
    prompt = client.get_prompt("customer-support", variables={"customer_name": "Alice"})
    print(prompt.text)
except LexioAuthenticationError:
    print("Check your LEXIO_API_KEY.")
except LexioPromptNotFoundError as e:
    print(f"Prompt not found: {e}")
except LexioRateLimitError as e:
    print(f"Rate limited. Retry after {e.retry_after_ms}ms.")
except LexioQuotaExceededError:
    print("Monthly token quota exceeded.")
except LexioVariableInterpolationError as e:
    print(f"Missing variables: {e}")
```

The SDK automatically retries on `429` with exponential backoff (250 ms → 500 ms → 1 s) before raising `LexioRateLimitError`.

---

## Python async client

Both `LexioClient` and `LexioRegressionClient` have async counterparts — `AsyncLexioClient` and `AsyncLexioRegressionClient` — that use `httpx.AsyncClient` under the hood.

```python
import asyncio
from lexio import AsyncLexioClient, AsyncLexioRegressionClient, RegressionTestCase

async def main():
    async with AsyncLexioClient() as client:
        prompt = await client.get_prompt(
            "customer-support",
            variables={"customer_name": "Alice", "issue": "Late delivery"},
        )
        print(prompt.text)

    # Async tollgate — all prompts checked concurrently via asyncio.gather
    async with AsyncLexioRegressionClient() as regression:
        gate = await regression.check_pipeline_tollgate(
            prompts=[
                TollgatePromptSpec(slug="support", candidate_label="staging", test_cases=[...]),
                TollgatePromptSpec(slug="summary", candidate_label="staging", test_cases=[...]),
            ],
            environment="staging",
        )
        print(gate.summary)

asyncio.run(main())
```

---

## CI/CD integration examples

### Pattern 1 — PR check (Node.js script)

Tag your prompt version with `pr-<number>` when you push changes to Lexio, then run this script in CI:

```js
// scripts/check-prompt-regression.mjs
import { LexioRegressionClient } from '@kenlexio/sdk';

const TEST_CASES = [
  { inputs: { customer_name: 'Alice', issue: 'Late delivery' },
    referenceAnswer: 'Apologise and track the shipment.' },
  { inputs: { customer_name: 'Bob',   issue: 'Damaged item' },
    referenceAnswer: 'Apologise and arrange a replacement.' },
  { inputs: { customer_name: 'Carol', issue: 'Billing error' },
    referenceAnswer: 'Apologise and escalate to billing.' },
];

const client = new LexioRegressionClient();
const result = await client.checkPRCommit({
  promptSlug: 'customer-support',
  prNumber: parseInt(process.env.PR_NUMBER, 10),
  testCases: TEST_CASES,
  evalCriteria: [
    { name: 'helpfulness', description: 'Does the response directly resolve the issue?' },
    { name: 'tone',        description: 'Is the tone empathetic and professional?' },
  ],
});

console.log(result.statusLine);
process.exit(result.passed ? 0 : 1);
```

```yaml
# .github/workflows/prompt-ci.yml
name: Prompt CI
on: [pull_request]
jobs:
  regression:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci
      - name: Prompt regression check
        env:
          LEXIO_API_KEY: ${{ secrets.LEXIO_API_KEY }}
          PR_NUMBER: ${{ github.event.number }}
        run: node scripts/check-prompt-regression.mjs
```

---

### Pattern 2 — Deployment tollgate (Python)

Block a staging deploy if any prompt in your release candidate regresses:

```python
# scripts/tollgate.py
import sys
from lexio import LexioRegressionClient, RegressionTestCase, TollgatePromptSpec

SUPPORT_CASES = [
    RegressionTestCase(inputs={"customer_name": "Alice", "issue": "Late delivery"},
                       reference_answer="Apologise and track the shipment."),
    RegressionTestCase(inputs={"customer_name": "Bob", "issue": "Damaged item"},
                       reference_answer="Apologise and arrange a replacement."),
]

SUMMARY_CASES = [
    RegressionTestCase(inputs={"order_id": "ORD-001"},
                       reference_answer="Shipped via FedEx on Jan 5."),
]

def main() -> None:
    client = LexioRegressionClient()
    gate = client.check_pipeline_tollgate(
        prompts=[
            TollgatePromptSpec(
                slug="customer-support",
                candidate_label="staging",
                test_cases=SUPPORT_CASES,
                eval_criteria=[
                    {"name": "helpfulness"},
                    {"name": "tone"},
                ],
            ),
            TollgatePromptSpec(
                slug="order-summary",
                candidate_label="staging",
                test_cases=SUMMARY_CASES,
                eval_criteria=[{"name": "accuracy"}],
            ),
        ],
        environment="staging",
        threshold=0.0,          # zero tolerance for production deploys
    )

    for r in gate.results:
        icon = "✓" if r.passed else "✗"
        print(f"  {icon} {r.slug}: baseline={r.baseline_score:.1%}  "
              f"candidate={r.candidate_score:.1%}  delta={r.delta:+.1%}")

    print(f"\n{gate.summary}")

    if not gate.passed:
        sys.exit(1)

if __name__ == "__main__":
    main()
```

---

### Pattern 3 — Inline test suite (TypeScript, no CI file needed)

Embed the regression check directly in your test suite so it runs with `npm test`:

```ts
// test/prompt-regression.test.ts
import { LexioRegressionClient } from '@kenlexio/sdk';

const client = new LexioRegressionClient();

describe('customer-support prompt', () => {
  it('candidate matches baseline quality', async () => {
    const result = await client.checkRegression({
      promptSlug: 'customer-support',
      candidateLabel: 'v2-candidate',
      testCases: [
        { inputs: { customer_name: 'Alice', issue: 'Late delivery' } },
        { inputs: { customer_name: 'Bob',   issue: 'Wrong item' } },
      ],
      threshold: -0.05,  // 5% tolerance in dev
    });

    console.log(`Delta: ${(result.delta * 100).toFixed(1)}%`);
    expect(result.passed).toBe(true);
  }, 60_000); // allow 60 s for the API round-trip
});
```
