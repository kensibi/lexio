# Lexio SDK

Official SDKs for [Lexio](https://lexio.studio), a governed prompt delivery platform. Available for **TypeScript/Node.js** (`@kenlexio/sdk`) and **Python** (`lexio-sdk`).

Current version: **1.1.0** for both packages.

With the SDK you can fetch the approved version of a prompt at runtime (with variable interpolation, caching and retries), start multi-model comparisons with optional LLM-as-judge scoring, and check your quota. Creating and editing prompts and versions is done in the dashboard or over the REST API (see the [root README](../README.md#rest-api)); the SDK clients do not wrap those endpoints. They do wrap **promote and rollback** (see [Promote and roll back](#promote-and-roll-back)), so a CI/CD pipeline can make a version live.

---

## Contents

- [Installation](#installation)
- [Authentication](#authentication)
- [Fetch a prompt](#fetch-a-prompt)
- [List prompts](#list-prompts)
- [Run a comparison](#run-a-comparison)
- [Test runs (known issue)](#test-runs-known-issue)
- [Promote and roll back](#promote-and-roll-back)
- [Quota](#quota)
- [Command line](#command-line)
- [Caching, retries and timeouts](#caching-retries-and-timeouts)
- [Errors](#errors)

---

## Installation

**TypeScript / Node.js** (Node ≥ 18, ESM only: use `import`, not `require`)

```bash
npm install @kenlexio/sdk
```

**Python** (≥ 3.11, depends on `httpx` and `click`)

```bash
pip install lexio-sdk
```

---

## Authentication

Create an API key in the dashboard under **Settings → API Keys** (shown once, format `lx_live_...`). Keys carry scopes: `read` is enough to fetch prompts; starting comparisons and test runs needs `write`.

Set `LEXIO_API_KEY` in the environment and the client picks it up, or pass it explicitly:

```ts
import { LexioClient } from '@kenlexio/sdk';
const client = new LexioClient();                       // reads LEXIO_API_KEY
const explicit = new LexioClient({ apiKey: 'lx_live_...' });
```

```python
from lexio import LexioClient
client = LexioClient()                                  # reads LEXIO_API_KEY
explicit = LexioClient(api_key="lx_live_...")
```

Constructor options (TypeScript name / Python name): `baseUrl` / `base_url` (default `https://api.lexio.studio`), `cache`, `cacheMaxAge` / `cache_max_age`, `entitlementTtlMs` / `entitlement_ttl`, `timeoutMs` / `timeout`, `byokKeys` / `byok_keys`.

---

## Fetch a prompt

Returns the **stable** version by default, with `{{variables}}` interpolated.

```ts
const prompt = await client.getPrompt('customer-support', {
  variables: { customer_name: 'Alice', issue: 'My order has not arrived' },
});
console.log(prompt.text, prompt.version, prompt.tag);
```

```python
prompt = client.get_prompt(
    "customer-support",
    variables={"customer_name": "Alice", "issue": "My order has not arrived"},
)
print(prompt.text, prompt.version, prompt.tag)
```

Fetch another version with `tag` (a named label such as `staging`) or `version` (a version number):

```ts
await client.getPrompt('customer-support', { tag: 'staging' });
await client.getPrompt('customer-support', { version: 3, variables: {} });
```

```python
client.get_prompt("customer-support", tag="staging")
client.get_prompt("customer-support", version=3)
```

An unknown slug, tag or version throws `LexioPromptNotFoundError`; a `{{variable}}` without a value throws `LexioVariableInterpolationError`. The result is `{ slug, version, tag, text, modelHints, cachedAt }`; it does not include the version id (use `GET /sdk/prompts?slug=` over REST if you need `version_id`).

> `tag` and `version` are honoured by the API from backend release 2026-11-28 onward. Earlier backends ignored them and always returned the stable version.

---

## List prompts

```ts
const page = await client.listPrompts({ tags: ['support'], page: 1, pageSize: 20 });
page.data.forEach(p => console.log(p.slug, p.latestVersion));
```

```python
page = client.list_prompts(tags=["support"], page=1, page_size=20)
```

---

## Run a comparison

Comparisons run with **your own provider keys**, saved once in the dashboard (**Settings → Provider Keys**). Supported providers: Anthropic, OpenAI, Google, Groq, DeepSeek. Models currently configured:

| Provider | Model ids |
|---|---|
| Anthropic | `claude-haiku-4-5-20251001` |
| DeepSeek | `deepseek-chat`, `deepseek-reasoner` |
| Groq | `openai/gpt-oss-20b`, `openai/gpt-oss-120b` |

`submitComparison` starts a comparison for one prompt version (1–5 models) and returns immediately with a `comparisonId`; poll for the result.

```ts
const { comparisonId } = await client.submitComparison(
  versionId,                                   // prompt version id (from REST: version_id)
  { name: 'Alice' },                           // variables
  ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'],
  [{ name: 'Friendliness', description: 'Warm greeting', weight: 2 }, { name: 'Brevity' }],  // optional criteria
);
const result = await client.waitForResult(comparisonId, { pollIntervalMs: 2000, timeoutMs: 120000 });
for (const r of result.results) console.log(r.modelId, r.output, r.estimatedCostUsd, r.errorMessage);
```

```python
resp = client.submit_comparison(
    version_id, {"name": "Alice"}, ["openai/gpt-oss-20b", "openai/gpt-oss-120b"],
    eval_criteria=[{"name": "Friendliness", "description": "Warm greeting", "weight": 2.0}, {"name": "Brevity"}],
)
result = client.wait_for_result(resp.comparison_id, poll_interval=2.0, timeout=120.0)
for r in result.results:
    print(r.model_id, r.output, r.estimated_cost_usd, r.error_message)
```

- Status moves `pending` → `running` → `complete` | `failed`. It is `failed` only when every model fails; each result's error message says why (for example no key saved for that provider).
- **Scoring is opt-in:** without `eval_criteria` / `evalCriteria`, no judge scoring happens. With criteria, each output gets a 1–5 score per criterion with written reasoning, written by a separate asynchronous job; poll again if `evaluatorScore` is still empty when the comparison completes.
- Inline BYOK keys (`byokKeys`) work only for synchronous `runTests` calls (at most 4 prompt × model invocations). An asynchronous run that would use an inline key is rejected with HTTP 400 and surfaces as a normal API error; save the key in the dashboard (Settings → Provider Keys) for async runs. A client-level `byokKeys` is sent with every `runTests` call, so to use a saved key on a run with more than 4 invocations, use a client created without inline keys. Before this change such runs silently used the saved key instead. Inline keys for providers the run does not use are ignored.
- `listComparisons(promptSlug?, limit = 20)` / `list_comparisons(prompt_slug=None, limit=20)` returns recent comparisons.

---

## Test runs (known issue)

`runTests` / `run_tests` (a multi-prompt, multi-model run via `POST /sdk/tests`) currently does not return usable results from either SDK:

- the synchronous response nests results under `comparisons`, while the SDK reads a top-level `results`, so the list comes back empty;
- the asynchronous path returns a *test-run id*, but `getResult` / `waitForResult` poll the *comparison* endpoint, which does not know that id (404).

Use `submitComparison` above until this is fixed. Tracked in [`docs/known-limitations.md`](../docs/known-limitations.md).

---

## Promote and roll back

Make a version live from a pipeline. The API key needs the **`promote`** scope (Settings → API Keys; it can be limited to specific prompts). Full guide, with a GitHub Actions example and webhooks: [`docs/ci-promotion.md`](../docs/ci-promotion.md).

```ts
// Make version 7 live, but only if version 6 is live right now (otherwise LexioConflictError).
const result = await client.promote('greeting', { version: 7, expectCurrentVersion: 6 });
// { changed, alreadyLive, dryRun, action, from: { versionNumber: 6 }, to: { versionNumber: 7 }, eventId, requestId }

await client.promote('greeting', { version: 7, dryRun: true });   // validate without changing anything
await client.rollback('greeting');                                  // back to the version live before the last promotion
await client.rollback('greeting', { toVersion: 5 });                // or a specific one
const history = await client.listPromotions('greeting', { limit: 20 });
```

```python
result = client.promote("greeting", version=7, expect_current_version=6)   # result.to_version.version_number == 7
client.promote("greeting", version=7, dry_run=True)
client.rollback("greeting")                                                  # or rollback("greeting", to_version=5)
history = client.list_promotions("greeting", limit=20)
```

- **Safe to retry.** Every call carries an `Idempotency-Key` (generated, or pass `idempotencyKey` / `idempotency_key`); the SDK's own retries reuse it, so a repeated call promotes once. Promoting the version that is already live succeeds with `changed: false`.
- **Guard against races.** `expectCurrentVersion` / `expect_current_version` refuses the change when someone else changed what is live. It throws `LexioConflictError` with `code === 'stale_expected_version'` and `currentVersion`. A rollback with nothing to go back to throws it with `code === 'no_rollback_target'`.
- Every call returns a `requestId`: `GET /sdk/trace/{requestId}` shows the request and its audit events.

---

## Quota

```ts
const quota = await client.getQuotaStatus();   // { plan, usedTokens, limitTokens, remainingTokens, resetAt, ... }
```

```python
quota = client.get_quota_status()
```

Entitlement is cached for 60 seconds (`entitlementTtlMs` / `entitlement_ttl`); `checkEntitlement(true)` / `check_entitlement(force=True)` bypasses the cache.

---

## Command line

Both packages install a `lexio` command (`npx lexio ...` for the npm package):

```bash
lexio login                                   # store your API key locally
lexio status                                  # plan and quota
lexio get-prompt my-prompt --var topic=AI     # [--tag staging | --version 3] [--json]
lexio list-prompts                            # [--tag support] [--json]
lexio run-tests ...                           # see the test-run known issue
lexio get-result <id>
lexio list-comparisons                        # Python only: [--prompt my-prompt] [--limit 20]
lexio promote my-prompt --version 7 --expect 6 [--dry-run] [--idempotency-key K] [--json]
lexio rollback my-prompt [--to 5] [--expect 7] [--dry-run] [--json]
```

`promote` and `rollback` exit `0` on success (including "already live"), `1` on error, `2` on a usage error and `3` on a conflict (a stale `--expect`, or nothing to roll back to), so a pipeline can tell the cases apart. `LEXIO_BASE_URL` points the CLI at another deployment.

---

## Caching, retries and timeouts

- **Prompt cache:** off by default. Enable with `cache: true` / `cache=True`. It is stale-while-revalidate: entries are served immediately and refreshed in the background after `cacheMaxAge` seconds (default 300), and discarded after 24 hours.
- **Retries:** rate-limit (`429`) and network errors (`LexioNetworkError`, which also covers timeouts and unmapped statuses such as 5xx) are retried up to 3 times with backoff of 250, 500 and 1000 ms; a `Retry-After` header is honoured when longer.
- **Timeout:** 30 seconds per request by default.

---

## Errors

All errors extend `LexioError`.

| Error | When |
|---|---|
| `LexioAuthenticationError` | 401: missing, invalid or revoked API key |
| `LexioQuotaExceededError` | 402: monthly quota used up |
| `LexioEntitlementError` | 403: the key lacks a required scope or the plan does not allow it |
| `LexioPromptNotFoundError` | 404: unknown slug, tag, version or run |
| `LexioConflictError` | 409: `stale_expected_version` (with `currentVersion`) or `no_rollback_target`; never retried |
| `LexioRateLimitError` | 429, after retries are exhausted |
| `LexioVariableInterpolationError` | a `{{variable}}` has no value |
| `LexioNetworkError` | timeout, transport failure or any other non-2xx response |

```ts
import { LexioPromptNotFoundError, LexioRateLimitError } from '@kenlexio/sdk';
try { await client.getPrompt('missing'); }
catch (e) { if (e instanceof LexioPromptNotFoundError) { /* ... */ } }
```
