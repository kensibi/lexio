# Lexio

**Governed prompt delivery for production AI**

Lexio is a prompt management platform for teams building with LLMs. Every prompt change is versioned and auditable, nothing reaches clients until it is promoted to stable, and approved prompts are delivered at runtime through an SDK or REST API with the same discipline you apply to code.

Live at [lexio.studio](https://lexio.studio) · API at `https://api.lexio.studio`

---

## What Lexio does

| Capability | Description |
|---|---|
| **Versioned prompts** | Every change creates an immutable version. Versions carry a label (`draft`, `stable`, or a name such as `staging`). Templates use `{{variable}}` placeholders. |
| **Promotion to stable** | A version is only served by default once it is promoted to stable (dashboard "Promote Stable" or API). Clients can still request a specific `label`/`tag` or `version`. |
| **Runtime delivery** | SDKs and the REST API fetch a prompt by slug, interpolate variables, cache it, and retry on rate limits. |
| **Delivery log** | Every `GET /sdk/prompts?slug=` call is logged (prompt, version, key, latency, status) and queryable. |
| **Multi-model comparison** | Run one prompt across up to 5 models in a single call using **your own provider keys** (Anthropic, OpenAI, Google, Groq, DeepSeek). |
| **LLM-as-judge scoring** | Pass `eval_criteria` and each output is scored per criterion by a judge model reached through the Vercel AI Gateway. |
| **Encrypted storage** | Prompt templates and your provider keys are encrypted in Supabase Vault. Lexio API keys are stored only as SHA-256 hashes. |
| **Audit trail** | Dashboard actions (create, promote, key creation/revocation, team changes, retention purges) are recorded and shown on the Audit Log page. |
| **Retention** | Raw model output text is deleted automatically after the organisation's retention period (90 days by default). Scores and metadata are kept. |

Sign-in: email and password, Google, or GitHub.

---

## Architecture

```
Browser / SDK / CLI
        │
        ├─► lexio.studio ─ Next.js 16 (App Router, React 19, Tailwind 4) on Vercel
        │        └─ reads RLS-scoped api.* views directly from Supabase,
        │           calls the backend for everything else
        │
        └─► api.lexio.studio ─ FastAPI (Python 3.12) on Vercel Functions (region dub1)
                 │
                 ├─ Supabase Postgres  (private schema, api views/functions, Vault, Auth)
                 ├─ Vercel Queues      (async jobs: comparisons, scoring, webhooks)
                 ├─ Upstash Redis      (rate limits, quota and model-config cache; optional, fails open)
                 ├─ Supabase pg_cron   (schedules: notifications, model-config refresh, retention purge, health check)
                 ├─ Resend (SMTP)      (transactional email)
                 └─ LLM providers      (your keys, for comparisons) · Vercel AI Gateway (judge)
```

Details: [`docs/architecture.md`](docs/architecture.md). Operations and releases: [`docs/operations.md`](docs/operations.md).

---

## Repository layout

```
lexio/
├── frontend/      Next.js app: marketing site, auth, dashboard (/app/*), /privacy, /terms
├── backend/       FastAPI app (app/routes/{sdk,dashboard,internal}), jobs, queue consumer, tests
├── sdk/
│   ├── typescript/  @kenlexio/sdk (npm)
│   └── python/      lexio-sdk (PyPI)
├── supabase/      migrations/, templates/ (auth emails), functions/ (health-check, legacy on-user-signup), config.toml
├── docs/          architecture, operations, known limitations, job/redis/DNS/email notes
├── ops/           secret rotation workflows and policy
├── evaluator/     Bruno API request collections for exercising the judge and dashboard endpoints
├── PRD/           original product requirement notes (see PRD/README.md for status)
└── .github/workflows/  deploy-production, pr, sdk-publish, rotate/revoke secrets, branch protection check
```

---

## SDK quick start

Current version: **1.1.0** for both SDKs.

### TypeScript

```bash
npm install @kenlexio/sdk
```

```ts
import { LexioClient } from '@kenlexio/sdk';

const lexio = new LexioClient({ apiKey: process.env.LEXIO_API_KEY });

// Fetch the stable version and interpolate variables
const prompt = await lexio.getPrompt('customer-support', {
  variables: { customer_name: 'Alice', issue: 'Late delivery' },
});
console.log(prompt.text);

// Compare models with judge scoring (needs provider keys saved in the dashboard)
const run = await lexio.submitComparison(
  versionId,                       // prompt version id
  { name: 'Alice' },               // variables
  ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'],
  [{ name: 'Friendliness', description: 'Warm greeting', weight: 1 }],  // evalCriteria
);
```

### Python

```bash
pip install lexio-sdk
```

```python
from lexio import LexioClient

client = LexioClient()  # reads LEXIO_API_KEY from the environment
prompt = client.get_prompt("customer-support", variables={"customer_name": "Alice"})
print(prompt.text)
```

Both packages also ship a `lexio` command-line tool (`login`, `status`, `get-prompt`, `list-prompts`, `run-tests`, `get-result`). The full reference, including caching, retries and errors, is in [`sdk/README.md`](sdk/README.md).

> Creating and editing prompts is done in the dashboard or over REST. The SDK clients are read/run oriented and do not wrap the management endpoints.

---

## REST API

**Base URL:** `https://api.lexio.studio` · **Auth:** `x-api-key: lx_live_...` on SDK routes (dashboard routes use a Supabase session JWT).

API keys carry scopes: `read`, `write`, `admin` (implies write) and `promote` (change which version is live; not implied by any other scope, and optionally limited to specific prompts). Mutating endpoints reject keys without the needed scope with 403.

### Prompts and versions (`/sdk`)

| Method | Path | Description |
|---|---|---|
| `GET` | `/sdk/prompts?slug=&label=&tag=&version=` | Fetch one prompt. Default is the stable version. `tag` is an alias of `label`; `version` selects a version number. Unknown label/version returns 404. |
| `GET` | `/sdk/prompts` | List prompts (paginated, `tags` filter). |
| `POST` | `/sdk/prompts` | Create a prompt (write scope). |
| `PATCH` / `DELETE` | `/sdk/prompts/{id}` | Update metadata / soft-delete. |
| `GET` / `POST` | `/sdk/prompts/{id}/versions` | List / create a version (Vault-encrypted). |
| `PATCH` / `DELETE` | `/sdk/prompts/{id}/versions/{vid}` | Update label / delete a version. |
| `POST` | `/sdk/prompts/{id or slug}/promote` | Make a version live (`promote` scope). Body: `version_number` or `version_id`, optional `expected_current_version`, `dry_run`; header `Idempotency-Key`. 409 if the live version is not the expected one. |
| `POST` | `/sdk/prompts/{id or slug}/rollback` | Go back to the previously live version, or `to_version` (`promote` scope). Same guards as promote. |
| `GET` | `/sdk/prompts/{id or slug}/promotions` | History of promotions and rollbacks, newest first. |
| `GET` | `/sdk/trace/{request_id}` | The request, the jobs it queued and its audit events (30 days). |

Promotion is built for CI/CD: see [`docs/ci-promotion.md`](docs/ci-promotion.md).

Usage: the dashboard's **API usage** page (and `GET /dashboard/usage`, session token, member or above) shows your organisation's calls, how many succeeded or failed and why, by key, prompt, endpoint and SDK version, for up to 30 days. Only calls made with one of your valid keys, or by signed-in users of your organisation, are counted. Daily figures are UTC days.

### Comparisons, tests, quota, analytics (`/sdk`)

| Method | Path | Description |
|---|---|---|
| `POST` | `/sdk/comparisons` | Start a comparison. Body: `prompt_version_id` (or `raw_prompt_text`), `variables`, `model_ids` (1–5), optional `eval_criteria`. Returns `comparison_id`, status `pending`. |
| `GET` | `/sdk/comparisons` | List recent comparisons. |
| `GET` | `/sdk/comparisons/{id}` | Comparison status and results. |
| `GET` | `/sdk/comparisons/{id}/result` | Results in test-run shape (outputs, tokens, cost, judge scores). |
| `POST` / `GET` | `/sdk/tests`, `/sdk/tests/{run_id}` | Multi-prompt, multi-model test runs (sync, or async above 4 invocations). |
| `GET` | `/sdk/quotas` | Plan, monthly token usage and remaining tokens. |
| `GET` | `/sdk/analytics/invocations` | Paginated delivery log (`page`, `page_size` ≤ 100, `slug`, `from_ts`, `to_ts`). |

`GET /health` is the only unauthenticated endpoint.

Comparison status values: `pending` → `running` → `complete` | `failed`.

---

## Security model

- **Prompt templates** live encrypted in Supabase Vault and are read through the `prompt_versions_with_template` view; the plain column is always empty.
- **API keys** are shown once at creation and stored only as SHA-256 hashes. A revoked key stops authenticating immediately.
- **Provider keys (BYOK)** are stored encrypted in Vault, scoped to the organisation, and used only to run requests that organisation makes.
- **Tenant isolation:** the dashboard reads through RLS-scoped `api.my_*` views; backend queries use the service role and always filter by the organisation taken from the verified JWT or API key.
- **Roles:** `owner > admin > member > viewer`; key and team management need admin or owner.
- **Privacy:** see the public [Privacy Policy](https://lexio.studio/privacy) and [Terms](https://lexio.studio/terms).

---

## Development

```bash
# Backend (needs backend/.env, see backend/.env.example)
cd backend && pip install -e ".[dev]" && uvicorn app.main:app --reload   # :8000
cd backend && pytest

# Frontend
cd frontend && npm install && npm run dev                                # :3000

# SDKs
cd sdk/typescript && npm run typecheck && npm run build
cd sdk/python && pip install -e ".[dev]" && pytest
```

Commands, environment variables and workflow conventions are in [`CLAUDE.md`](CLAUDE.md).

---

## Deployment

Everything deploys from GitHub Actions on merge to `main` (`.github/workflows/deploy-production.yml`): pre-deploy checks → Supabase migrations → Edge Functions and email templates → smoke tests → backend and frontend to Vercel, each followed by a health check.

| Component | Where |
|---|---|
| Frontend | Vercel project `lexio` → `lexio.studio` |
| Backend | Vercel project `lexio-backend` → `api.lexio.studio` |
| Database, Auth, Vault, cron | Supabase project `onrhakwmnrvaushraxfv` |

Health checks: `curl https://api.lexio.studio/health` → `{"status":"ok","service":"lexio-backend"}`.

---

## Plans and limits

Every account is on the free plan; paid plans and billing are intentionally disabled.

- Monthly token limit: 500,000 tokens (reported by `GET /sdk/quotas`).
- Comparisons use **your own provider keys** (Settings → Provider Keys); Lexio does not run models for you.
- The backend rate-limits each credential to 60 requests per minute (when Redis is available).
- See [`docs/known-limitations.md`](docs/known-limitations.md) for the current gaps.
