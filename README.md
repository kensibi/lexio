# Lexio

**Prompt registry for production AI — Early Access**

Lexio is a prompt management platform for teams building with LLMs. Version prompts, manage them programmatically via SDK or REST API, and monitor every invocation — with the same discipline you apply to code.

---

## What Lexio does

| Capability | Description |
|---|---|
| **Prompt versioning** | Every change creates an immutable version. Stable, draft, and named labels (e.g. `v2-candidate`, `staging`). |
| **SDK prompt management** | Create, update, and delete prompts and versions directly from your code or CI pipeline via API key. |
| **Live prompt fetch** | Retrieve the active version of any prompt at runtime with in-memory caching and automatic retries. |
| **Invocation analytics** | Every `getPrompt` call is logged. Query your invocation history with pagination, slug filtering, and date ranges. |
| **Multi-model comparison** | Run a prompt across Claude, GPT-4o, DeepSeek, Gemini, or Ollama in a single API call. |
| **LLM-as-judge scoring** | Score outputs per criterion with a cost-efficient judge model. Consensus check flags divergent scores. |
| **Prompt regression CI** | Block a PR or deploy if a candidate prompt scores below the stable baseline. |
| **Encrypted storage** | All prompt templates stored with AES-256 Vault encryption. Scoped API keys. Never logged in plaintext. |

---

## Architecture

```
Browser / SDK  →  lexio.studio (Next.js 16, React 19, Tailwind 4)
                            ↓
               api.lexio.studio (FastAPI, Python 3.12)
                            ↓
               Supabase PostgreSQL (private schema)
               Redis / ARQ (async job queue)
                            ↓
          LLM providers (Claude · GPT · DeepSeek · Gemini · Ollama)
```

---

## Repository layout

```
lexio/
├── frontend/          Next.js dashboard + early-access landing page
├── backend/           FastAPI monolith — all API routes, ARQ jobs
│   └── app/
│       ├── routes/sdk/     SDK-facing endpoints (prompts, comparisons, analytics)
│       ├── routes/dashboard/  Dashboard endpoints (JWT-only)
│       └── routes/public/  Unauthenticated endpoints (early-access signup)
├── sdk/
│   ├── src/           TypeScript SDK source
│   └── python/        Python SDK source
├── supabase/
│   ├── migrations/    PostgreSQL schema migrations
│   └── functions/     Deno Edge Functions (legacy)
└── evaluator/         LLM-as-judge setup (Ollama)
```

---

## SDK quick start

### TypeScript

```bash
npm install lexio-sdk
```

```ts
import { LexioClient } from 'lexio-sdk';

const lexio = new LexioClient({ apiKey: process.env.LEXIO_API_KEY });

// Fetch and interpolate a prompt
const prompt = await lexio.getPrompt('customer-support', {
  customer_name: 'Alice',
  issue: 'Late delivery',
});
console.log(prompt.text); // interpolated, ready to send to an LLM

// Manage prompts programmatically
const { promptId } = await lexio.createPrompt({
  slug: 'order-summary',
  name: 'Order Summary',
});

await lexio.createVersion(promptId, {
  template: 'Summarise order {{order_id}} for {{customer_name}}.',
  label: 'stable',
});

// Query invocation analytics
const page = await lexio.listInvocations({ slug: 'customer-support', pageSize: 50 });
console.log(`${page.total} calls recorded`);
```

### Python

```bash
pip install lexio-sdk
```

```python
from lexio import LexioClient

client = LexioClient()  # reads LEXIO_API_KEY from environment

prompt = client.get_prompt("customer-support", variables={"customer_name": "Alice"})
print(prompt.text)
```

See [`sdk/README.md`](sdk/README.md) for the full SDK reference.

---

## REST API

All SDK operations are also available as plain HTTP — useful for languages without an official SDK.

**Base URL:** `https://api.lexio.studio`

**Auth:** `x-api-key: lx_...` header on every request.

### Prompts

| Method | Path | Description |
|---|---|---|
| `GET` | `/sdk/prompts?slug=&label=` | Fetch single prompt by slug (cached) |
| `GET` | `/sdk/prompts` | List all prompts (paginated) |
| `POST` | `/sdk/prompts` | Create a prompt |
| `PATCH` | `/sdk/prompts/{id}` | Update prompt metadata |
| `DELETE` | `/sdk/prompts/{id}` | Soft-delete a prompt |

### Versions

| Method | Path | Description |
|---|---|---|
| `GET` | `/sdk/prompts/{id}/versions` | List versions |
| `POST` | `/sdk/prompts/{id}/versions` | Create a version (vault-encrypted) |
| `PATCH` | `/sdk/prompts/{id}/versions/{vid}` | Update version label |
| `DELETE` | `/sdk/prompts/{id}/versions/{vid}` | Delete a version |

### Analytics

| Method | Path | Description |
|---|---|---|
| `GET` | `/sdk/analytics/invocations` | Paginated invocation log |

Query params: `page`, `page_size` (max 100), `slug`, `from_ts`, `to_ts` (ISO timestamps).

### Public

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/public/early-access` | None | Register for early access |

**`POST /public/early-access` body:**
```json
{ "name": "Ada Lovelace", "email": "ada@example.com", "company": "Acme", "use_case": "..." }
```
Returns `201 { "status": "registered" }` or `200 { "status": "already_registered" }`.

---

## SDK method reference

### `LexioClient`

#### Prompt retrieval

| Method | Description |
|---|---|
| `getPrompt(slug, variables?, label?)` | Fetch and interpolate. In-memory cache, 60 s TTL. Automatic retry on 429. |
| `listPrompts(options?)` | List prompts. Filter by `tags`, paginate with `limit`/`offset`. |

#### Prompt management *(requires write-scoped API key)*

| Method | Description |
|---|---|
| `createPrompt(options)` | Create a prompt. `slug` must match `[a-z0-9][a-z0-9\-_]{0,63}`. |
| `updatePrompt(promptId, options)` | Update `name`, `description`, or `tags`. |
| `deletePrompt(promptId)` | Soft-delete (recoverable from dashboard). Clears local cache. |
| `listVersions(promptId)` | List all versions for a prompt. |
| `createVersion(promptId, options)` | Create a new vault-encrypted version. |
| `updateVersion(promptId, versionId, options)` | Update version label only (template is immutable). |
| `deleteVersion(promptId, versionId)` | Permanently delete a version. |

#### Analytics

| Method | Description |
|---|---|
| `listInvocations(options?)` | Paginated invocation log. Filter by `slug`, `from`, `to`. |

#### Comparisons & quota

| Method | Description |
|---|---|
| `submitComparison(options)` | Fire-and-forget A/B job. Returns tracking ID. |
| `listComparisons(options?)` | Recent comparison results. |
| `getQuotaStatus()` | Current plan, token usage, rate-limit headroom. |

---

## Invocation logging

Every call to `GET /sdk/prompts?slug=` is logged to `sdk_invocations` as a background task — no added latency to the hot path. Each record captures:

- `org_id`, `prompt_id`, `version_id`, `api_key_id`
- `slug`, `label`
- `latency_ms`, `status_code`
- `created_at`

Query via `GET /sdk/analytics/invocations` or directly through `listInvocations()`.

---

## Security model

- **Prompt templates** — AES-256 encrypted at rest in Supabase Vault. Read through `prompt_versions_with_template` view only; never stored in plaintext columns.
- **API keys** — SHA-256 hashed before storage. Keys are displayed once on creation.
- **Scopes** — keys carry `read` and/or `write` scopes. Write operations are rejected with 403 for read-only keys.
- **Tenant isolation** — all queries filter by `org_id` derived from the authenticated key or JWT. Cross-tenant access is structurally impossible at the DB layer (service-role queries always include org filter).
- **Unauthenticated surface** — only `POST /public/early-access` and `GET /health` are accessible without a key.

---

## Deployment

| Component | Location | Deploy |
|---|---|---|
| Frontend | Vercel | `cd frontend && vercel --prod` |
| Backend | Oracle VM `ubuntu@79.72.81.249` | `rsync` + Docker rebuild (automated via GitHub Actions on push to `main`) |
| DB migrations | Supabase project `onrhakwmnrvaushraxfv` | `supabase db push` (automated via `deploy-production.yml`) |

Health check: `curl https://api.lexio.studio/health` → `{"status":"ok"}`

---

## Early access

Lexio is in early access — all accounts are on the free plan. To register, visit [lexio.studio](https://lexio.studio) or `POST /public/early-access`.

| Plan | Tokens/month | Notes |
|---|---|---|
| Free (Early Access) | 1 M | All features unlocked during EA period |
