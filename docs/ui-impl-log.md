# Lexio UI Implementation Log

**Last updated:** 2026-06-14  
**Frontend framework:** Next.js 16.2.7 (App Router, Turbopack)  
**Deployed at:** https://frontend-theta-jade-85.vercel.app  
**Supabase project:** onrhakwmnrvaushraxfv  
**Supabase custom domain:** https://app.lexio.studio

---

## Architecture Overview

The frontend is a Next.js App Router application under `frontend/`. All data fetching uses the Supabase JS client (`@supabase/ssr`) pointing to the `api` schema, which exposes row-level-secured views over the private schema. Edge function calls are made via `lib/api.ts` using the session JWT as a Bearer token.

Authentication uses Supabase Auth with email/password and GitHub OAuth. The `on-user-signup` edge function fires as an auth hook on new signups, creating the organisation and user records and stamping `organisation_id` into the JWT `app_metadata`.

Environment variables: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (publishable key, not the legacy anon key).

---

## Pages

### Auth

| Route | Status | Notes |
|---|---|---|
| `/login` | ✅ Live | Email/password + GitHub OAuth |
| `/signup` | ✅ Live | Email/password + GitHub OAuth |
| `/reset-password` | ✅ Live | Supabase magic link flow |

### App Shell

| Route | Status | Notes |
|---|---|---|
| `/app` (layout) | ✅ Live | Sidebar nav, session guard, org context |

### Dashboard

| Route | Status | Notes |
|---|---|---|
| `/app/dashboard` | ✅ Live | Server component; parallel fetches for token totals, monthly cost, active comparison count, recent 5 comparisons |

### Prompts

| Route | Status | Notes |
|---|---|---|
| `/app/prompts` | ✅ Live | Fetches `api.my_prompts`; tag filter; status badges; version count |
| `/app/prompts/new` | ✅ Live | Calls `create-prompt` then `create-prompt-version` in sequence; variable schema builder |
| `/app/prompts/[slug]` | ✅ Live | Fetches prompt + all versions; version selector; system + user prompt display; variable list; Promote Stable wired to `promote-version` edge function |

### Compare

| Route | Status | Notes |
|---|---|---|
| `/app/compare` | ✅ Live | Fetches `api.available_models`; submits via `submit-comparison`; Realtime subscription on `comparison_result:{id}` channel; fallback polling at T+5s every 3s; 120s hard timeout |
| `/app/compare/[id]` | ✅ Live | Fetches comparison + results from `api.my_comparisons` + `api.my_comparison_results`; highlights best model by composite score; shows latency, token counts, cost per model |

### Settings

| Route | Status | Notes |
|---|---|---|
| `/app/settings/api-keys` | ✅ Live | Fetches `api.my_api_keys`; generate key via `generate-api-key`; raw key shown once on creation; revoke wired |
| `/app/settings/provider-keys` | ✅ Live | Manage BYOK provider credentials (Anthropic, OpenAI, Google). Add/update via `manage-provider-key` POST; remove via DELETE. Keys encrypted before storage, never echoed back. |
| `/app/settings/team` | ✅ Live | Fetches `api.my_team_members` + `api.my_organisation`; invite via `manage-team`; free tier member cap enforced client-side |
| `/app/settings/billing` | ✅ Live (read-only) | Shows current plan, token usage, spend cap. **Subscription UI disabled (Day 2):** upgrade buttons, Stripe portal link, and invoice history removed. Pro/Team plans shown as "Paused / Not selectable". Sidebar "Upgrade Plan" CTA also removed. |

### Usage

| Route | Status | Notes |
|---|---|---|
| `/app/usage` | ✅ Live | Fetches `api.my_usage_summary`; 7/30/90-day selector; daily token bar chart; monthly totals; rate limit status panel (tokens/month live; req/min and req/day shown as plan limits — server-side counters not exposed via API) |

---

## Shared Infrastructure

| File | Purpose |
|---|---|
| `lib/supabase.ts` | Browser Supabase client (publishable key) |
| `lib/supabase-server.ts` | Server-side Supabase client for server components |
| `lib/api.ts` | `callFunction()` helper — attaches session JWT Bearer token to edge function calls |
| `lib/utils.ts` | Tailwind class merge utility |
| `types/index.ts` | Shared TypeScript interfaces for all API data shapes |
| `proxy.ts` | Supabase URL/key re-export for middleware |

---

## Component Library

All UI primitives are in `components/ui/` (shadcn/ui-style): Button, Input, Textarea, Select, Dialog, Dropdown, Progress, Badge, Avatar, Tabs, Table, Tooltip, Sheet, Card, Label, Separator.

Custom components:
- `components/layout/Sidebar.tsx` — nav sidebar with org context
- `components/layout/PageHeader.tsx` — page title + optional action slot
- `components/layout/LexioLogo.tsx` — brand mark
- `components/dashboard/MetricCard.tsx` — KPI card
- `components/dashboard/UsageChart.tsx` — recharts line chart (token usage over time)
- `components/dashboard/CostChart.tsx` — cost breakdown chart
- `components/prompts/PromptEditor.tsx` — prompt template editor with variable highlighting
- `components/prompts/VariableSidebar.tsx` — variable definition panel
- `components/shared/RateLimitBanner.tsx` — rate limit warning banner

---

## Database Views (api schema)

All views enforce org-scoping via `auth.jwt() -> 'app_metadata' ->> 'organisation_id'`. Views are in the `api` schema (PostgREST-exposed), reading from `private` schema tables (not directly exposed).

| View | Backing table | Key columns |
|---|---|---|
| `api.my_prompts` | `private.prompts` | Computed `status`, `version_count` |
| `api.my_prompt_versions` | `private.prompt_versions` | `user_prompt_template`, `system_prompt`, `variables` (jsonb), `is_stable` |
| `api.my_api_keys` | `private.api_keys` | `key_prefix`, `is_byok`, `scopes` — no raw key hash |
| `api.my_comparisons` | `private.comparisons` | `model_ids`, `duration_ms` (computed), `raw_prompt_text` |
| `api.my_comparison_results` | `private.comparison_results` | `output_text`, `scores`, `composite_score`, `latency_ms`, `cost_usd` |
| `api.my_team_members` | `private.users` | `email`, `display_name`, `role`, `joined_at` |
| `api.my_organisation` | `private.organisations` | `plan`, `monthly_token_limit`, `token_overage_hard_cap` |
| `api.my_usage_summary` | `private.token_usage` | `usage_date`, `input_tokens`, `output_tokens`, `cost_usd` |
| `api.available_models` | `private.model_configs` | `model_id`, `provider`, `input_cost_per_1k`, `output_cost_per_1k` |

---

## Day 2 Features (Intentionally Deferred)

- **Subscription / plan upgrade** — upgrade buttons, Stripe Customer Portal link, and invoice history removed from billing page. Pro and Team plans show as "Paused". `create-billing-portal` edge function exists but is not called from the UI. Re-enable when billing is ready to go live.

## Known Gaps / Not Yet Implemented

- ~~**Re-run comparison**~~ — ✅ Implemented
- ~~**Delete prompt**~~ — ✅ Implemented
- **GitHub OAuth** — requires GitHub OAuth app to be configured in Supabase Auth settings
- ~~**BYOK key management**~~ — ✅ Implemented: `/app/settings/provider-keys` page added (2026-06-14)
- **Webhook config** — no UI for managing outbound webhooks
- **SDK page** — not yet built
- ~~**Vanity URL**~~ — ✅ Custom domain live: `https://app.lexio.studio` (2026-06-14)

## Changes Applied (2026-06-14)

- **BYOK provider key management** — new `/app/settings/provider-keys` page; Sidebar nav entry added; `callFunction` extended to support `DELETE` method
- PR #23 merge conflicts resolved (`check-quotas`, `sdk-list-comparisons`, `sdk-list-prompts`) and merged to main

## Fixes Applied (2026-06-13)

- `DropdownMenuTrigger` in `Sidebar.tsx` — switched from `asChild` (Radix API) to `render={<button/>}` (base-ui API)
- Model picker — removed stale `.eq("is_active", true)` filter; `api.available_models` view already filters to active models
- `compare/page.tsx` — removed duplicate closing tags; added missing `BarChart2` import
- `eval_criteria` now passed from compare page to `submit-comparison` call
