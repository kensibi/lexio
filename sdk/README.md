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
- [Error handling](#error-handling)

---

## Installation

### TypeScript / Node.js

```bash
npm install @kenlexio-sdk/sdk
# or
pnpm add @kenlexio-sdk/sdk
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
import { LexioClient } from '@kenlexio-sdk/sdk';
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
import { LexioClient } from '@kenlexio-sdk/sdk';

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
} from '@kenlexio-sdk/sdk';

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
