# Lexio

**LLM Prompt Management & Evaluation Platform**

Lexio is a SaaS platform for teams that build with LLMs. It gives you versioned prompt storage, multi-model A/B comparison, LLM-as-judge scoring, and CI/CD quality gates — so you can ship prompt changes with the same confidence you ship code.

---

## What Lexio does

| Capability | How it works |
|---|---|
| **Prompt versioning** | Every change creates an immutable version. Stable, draft, and named tags (e.g. `v2-candidate`, `pr-42`). |
| **Multi-model comparison** | Run a prompt across any mix of Claude, GPT-4o, DeepSeek, Gemini, or self-hosted Ollama models in a single API call. |
| **LLM-as-judge scoring** | Each output is evaluated per criterion by a cost-efficient judge model (DeepSeek V4-Flash default). Consensus scoring via GPT-4o-mini flags divergent scores. |
| **Prompt regression CI** | SDK methods block a PR or deployment pipeline if a candidate prompt scores below the stable baseline. |
| **Suggestion engine** | Generate ranked prompt rewrites with rationale, estimated token impact, and a one-click apply-to-new-version flow. |
| **BYOK** | Bring your own Anthropic or OpenAI key. Stored encrypted at rest, decrypted only at invocation time, never logged. |

---

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│  app.lexio.dev  (Next.js 16 + React 19 + Tailwind 4)    │
└──────────────────────────┬──────────────────────────────┘
                           │ Supabase JS (anon key, api schema only)
┌──────────────────────────▼──────────────────────────────┐
│  api.lexio.dev/functions/v1  (Deno Edge Functions × 43) │
│  Supabase PostgreSQL 16  (private schema, 14 tables)     │
│  Upstash Redis  (rate limiting, model config cache)      │
│  QStash  (async model invocations, scoring, webhooks)    │
└──────────────────────────┬──────────────────────────────┘
                           │
         ┌─────────────────┼─────────────────┐
         ▼                 ▼                 ▼
   @lexio/sdk         lexio-sdk          Claude / GPT /
   (TypeScript)       (Python)           DeepSeek / Ollama
```

---

## Repository layout

```
lexio/
├── frontend/                  Next.js dashboard (app.lexio.dev)
├── supabase/
│   ├── functions/             43 Deno Edge Functions
│   │   ├── _shared/           Shared modules (auth, evaluator, providers, …)
│   │   ├── run-tests/         Multi-model test runner (sync + async)
│   │   ├── score-outputs/     LLM-as-judge scoring (QStash callback)
│   │   ├── prompt-regression/ Regression check for CI/CD pipelines  ← new
│   │   └── …
│   └── migrations/            26 PostgreSQL migrations
├── sdk/
│   ├── src/                   TypeScript SDK source (@lexio/sdk)
│   │   ├── client.ts          LexioClient
│   │   ├── regression.ts      LexioRegressionClient  ← new
│   │   └── …
│   ├── python/lexio/          Python SDK (lexio-sdk)
│   │   ├── client.py          LexioClient / AsyncLexioClient
│   │   ├── regression.py      LexioRegressionClient / AsyncLexioRegressionClient  ← new
│   │   └── …
│   └── README.md              Full SDK documentation with examples
├── PRD/                       Product requirements and design documents
├── docs/                      Implementation logs and gap analysis
└── evaluator/                 LLM-as-judge architecture notes
```

---

## SDK quick start

### TypeScript

```bash
npm install @lexio/sdk
```

```ts
import { LexioClient, LexioRegressionClient } from '@lexio/sdk';

// Fetch and use a prompt
const client = new LexioClient();
const prompt = await client.getPrompt('customer-support', {
  customer_name: 'Alice',
  issue: 'Late delivery',
});
// prompt.text is ready to send to any LLM

// Block a PR if the prompt regresses
const regression = new LexioRegressionClient();
const result = await regression.checkPRCommit({
  promptSlug: 'customer-support',
  prNumber: 42,
  testCases: [
    { inputs: { customer_name: 'Alice', issue: 'Late delivery' } },
  ],
});
console.log(result.statusLine);
// ✓ PASS customer-support: +2.3% vs stable (v3)
if (!result.passed) process.exit(1);
```

### Python

```bash
pip install lexio-sdk
```

```python
from lexio import LexioClient, LexioRegressionClient, RegressionTestCase

# Fetch and use a prompt
client = LexioClient()
prompt = client.get_prompt("customer-support", variables={"customer_name": "Alice"})

# Gate a deployment — all prompts must pass
regression = LexioRegressionClient()
gate = regression.check_pipeline_tollgate(
    prompts=[
        TollgatePromptSpec(
            slug="customer-support",
            candidate_label="staging",
            test_cases=[RegressionTestCase(inputs={"customer_name": "Alice"})],
        ),
    ],
    environment="staging",
)
print(gate.summary)
if not gate.passed:
    raise SystemExit(1)
```

See [`sdk/README.md`](sdk/README.md) for the complete SDK reference.

---

## SDK capabilities summary

### `LexioClient`

| Method | Purpose |
|---|---|
| `getPrompt(slug, variables?, label?)` | Fetch and interpolate a prompt; in-memory cache (60 s default) |
| `listPrompts(tags?, limit?, offset?)` | Discover prompts with tag filtering and pagination |
| `runTests(config)` | Run prompt × model matrix; sync (≤ 4 calls) or async via queue |
| `getResult(runId)` | Poll status of an async test run |
| `waitForResult(runId)` | Block until a run completes or times out |
| `submitComparison(...)` | Fire-and-forget A/B job; returns a tracking ID |
| `listComparisons(...)` | Retrieve recent comparisons and scored results |
| `getQuotaStatus()` | Check plan, token usage, and rate-limit headroom |

### `LexioRegressionClient`

| Method | Default threshold | Purpose |
|---|---|---|
| `checkRegression(options)` | `0` (must match or beat) | Core: run baseline + candidate, score both, return `{ passed, delta, results[] }` |
| `checkPRCommit(options)` | `-0.05` (5 % slack) | PR hook: auto-label from PR number, return `statusLine` string |
| `checkPipelineTollgate(options)` | `0` (zero tolerance) | Deploy gate: check multiple prompts in parallel, never throws, return `summary` |

---

## Scoring

Outputs are scored per criterion by the LLM judge:

- **Score range:** 1–5 per criterion, normalised to 0–1 overall
- **Default judge:** DeepSeek V4-Flash via OpenRouter (≈ $1.50–$2.25 per 1,000 evaluations)
- **Consensus check:** scores diverging > 20 % are audited by GPT-4o-mini
- **BYOK judge:** set `eval_model_id` on a comparison to use your own model
- **Self-hosted:** Ollama support via OpenAI-compatible API

---

## Key design documents

| Document | Contents |
|---|---|
| [`PRD/lexio-overall-design.md`](PRD/lexio-overall-design.md) | Full system design: schema, Redis, billing, security model |
| [`PRD/lexio-sdk-design.md`](PRD/lexio-sdk-design.md) | SDK API surface, regression client, CLI spec |
| [`PRD/lexio-edge-functions.md`](PRD/lexio-edge-functions.md) | All 43 edge function specs and triggers |
| [`PRD/llm-judge.md`](PRD/llm-judge.md) | LLM-as-judge scoring design and criteria schema |
| [`docs/implementation-gap-analysis.md`](docs/implementation-gap-analysis.md) | Known gaps and remediation plan |
| [`sdk/README.md`](sdk/README.md) | SDK documentation with full code examples |

---

## Billing

| Plan | Monthly | Tokens | Notes |
|---|---|---|---|
| Free | $0 | 1 M | Platform keys, 1 model per comparison |
| Pro | $25 | 10 M | BYOK, 3 models, webhook delivery |
| Team | $599 | 100 M | Org billing, 5 models, SSO |
| Enterprise | Custom | Custom | SLA, dedicated support, custom retention |
