@AGENTS.md

# Lexio Frontend — Agent Context

## What this app is
Lexio is a SaaS LLM prompt management platform. Core features:
- **Prompt versioning** — immutable history, stable/draft promotion
- **Multi-model comparison** — A/B test any LLMs side-by-side in one API call
- **LLM-as-judge scoring** — composite quality scores via AI evaluator
- **Regression gates** — CI/CD SDK blocks deploys when quality drops
- **Team workspaces** — billing, API keys, BYOK provider keys, invite/remove members

## Stack
- **Next.js 16** (App Router, Turbopack) + **React 19**
- **Tailwind CSS 4** + **shadcn/ui** components
- **Supabase** (PostgreSQL + 43 Deno Edge Functions) — backend and auth
- **TypeScript** throughout

## Running locally
```bash
cd frontend
# Requires env vars:
# NEXT_PUBLIC_SUPABASE_URL=...
# NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=...
npm run dev        # starts on :3000
npx tsc --noEmit  # type-check
```

## Design system
Theme: **dark technical** — deep `#0b0e14` background, `#00d4a8` teal primary, monospace typography.

CSS variables of note:
- `--primary`: `#00d4a8` (teal) — all buttons, active states, links
- `--background`: `#0b0e14`
- `--layer-lowest/low/base/high`: surface depth system
- `--panel-border`: subtle border color
- `--text-soft/subtle`: muted text hierarchy

**Do not use hardcoded hex values** where CSS variables exist. Do not use blue (`#3b82f6`) or violet (`#8b5cf6`) — the primary is teal (`#00d4a8`).

## Route map
| Route | Auth | File |
|---|---|---|
| `/` | Public | `app/page.tsx` — marketing landing page |
| `/login` | Public | `app/(auth)/login/page.tsx` |
| `/signup` | Public | `app/(auth)/signup/page.tsx` |
| `/reset-password` | Public | `app/(auth)/reset-password/page.tsx` |
| `/app/dashboard` | Protected | `app/app/dashboard/page.tsx` |
| `/app/prompts` | Protected | `app/app/prompts/page.tsx` |
| `/app/prompts/new` | Protected | `app/app/prompts/new/page.tsx` |
| `/app/prompts/[slug]` | Protected | `app/app/prompts/[slug]/page.tsx` |
| `/app/compare` | Protected | `app/app/compare/page.tsx` |
| `/app/compare/[id]` | Protected | `app/app/compare/[id]/page.tsx` |
| `/app/usage` | Protected | `app/app/usage/page.tsx` |
| `/app/docs` | Protected | `app/app/docs/page.tsx` |
| `/app/settings/api-keys` | Protected | `app/app/settings/api-keys/page.tsx` |
| `/app/settings/provider-keys` | Protected | `app/app/settings/provider-keys/page.tsx` |
| `/app/settings/team` | Protected | `app/app/settings/team/page.tsx` |
| `/app/settings/billing` | Protected | `app/app/settings/billing/page.tsx` |

Auth guard is in `app/app/layout.tsx` — redirects to `/login` if no Supabase session.

## Key components
| File | Role |
|---|---|
| `components/layout/AppShell.tsx` | **Client** — manages mobile sidebar open/close state, renders Sidebar + TopBar |
| `components/layout/Sidebar.tsx` | **Client** — fixed 240px nav; mobile: slide-in drawer with close button |
| `components/layout/TopBar.tsx` | **Client** — breadcrumbs + search (⌘K) + Deploy button; hamburger on mobile |
| `components/layout/LexioLogo.tsx` | SVG logo with purple gradient, 3 sizes (sm/md/lg) |
| `components/layout/CommandPalette.tsx` | ⌘K modal search |
| `components/layout/PageHeader.tsx` | Reusable page title + description + action slot |
| `components/shared/Sparkline.tsx` | Mini SVG chart |

## API layer
All backend calls go through `lib/api.ts → callFunction(name, body, method?)` which calls the **Python FastAPI backend** at `NEXT_PUBLIC_LEXIO_API_URL` (production: `https://api.lexio.studio`). The backend is NOT Supabase Edge Functions.

Direct Supabase reads (for display data) use RLS views (prefixed `my_`) via `createClient()`:
`my_prompts`, `my_prompt_versions`, `my_comparisons`, `my_comparison_results`, `my_api_keys`, `my_organisation`, `my_team_members`, `my_usage_summary`, `available_models`.

Mutations and SDK calls go through `callFunction()` → FastAPI:
- `POST dashboard/prompts` — create prompt
- `DELETE dashboard/prompts/:id` — soft delete
- `POST dashboard/prompts/:id/versions/:vid/promote` — mark stable
- `POST sdk/comparisons` — trigger multi-model comparison run
- `GET sdk/prompts` — list prompts (SDK)
- `GET sdk/quotas` — quota status

## Mobile responsiveness
- Sidebar is a slide-in drawer on `< md` breakpoints (hamburger toggle in TopBar)
- Grids: `grid-cols-2 lg:grid-cols-4` for metric cards
- Compare page: stacks to `flex-col` on mobile, `flex-row` on `md+`
- All tables have `overflow-x-auto`
- Auth pages: left panel hidden on mobile (form only)
