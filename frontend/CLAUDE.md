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
Theme: **Novu-inspired dark** — deep `#08090f` background, `#8b5cf6` violet primary, `#22d3ee` cyan accent.

Key CSS classes (defined in `app/globals.css`):
| Class | Purpose |
|---|---|
| `card-base` | Glass morphism card (blur, rgba border, dark bg) |
| `glass-card` | Lighter glass surface |
| `gradient-text` | Violet → blue gradient text |
| `feature-card` | Hover-glow feature card for landing page |
| `orb` / `orb-1/2/3` | Animated floating background orbs |
| `grid-bg` | Subtle dot/line grid overlay |
| `glow-primary` | Box-shadow violet glow |
| `animate-fade-in` | Standard entrance animation |
| `animate-result-in` | Scale+fade for comparison cards |
| `stagger` | Staggered children animation delays |

CSS variables of note:
- `--primary`: `#8b5cf6` (violet) — all buttons, active states, links
- `--background`: `#08090f`
- `--layer-low/base/high`: surface depth system
- `--border`: `rgba(255,255,255,0.06)`
- `--muted-foreground`: `#7878a0`

**Do not use hardcoded `#3b82f6` (blue).** The primary is now purple (`#8b5cf6`).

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
All backend calls go through `lib/api.ts → callFunction(name, body, method?)` which calls Supabase Edge Functions at `api.lexio.dev/functions/v1/{name}`.

Supabase RLS views (prefixed `my_`) expose only the authenticated user's data:
`my_prompts`, `my_prompt_versions`, `my_comparisons`, `my_comparison_results`, `my_api_keys`, `my_organisation`, `my_team_members`, `my_usage_summary`, `available_models`.

## Mobile responsiveness
The app is fully mobile-friendly (as of the mobile-friendly PR):
- Sidebar is a slide-in drawer on `< md` breakpoints (hamburger toggle in TopBar)
- Grids: `grid-cols-2 lg:grid-cols-4` for metric cards
- Compare page: stacks to `flex-col` on mobile, `flex-row` on `md+`
- All tables have `overflow-x-auto`
- Auth pages: left panel hidden on mobile (form only)

## Supabase Edge Functions (43 total)
Key functions called from the frontend:
- `submit-comparison` — triggers multi-model A/B run
- `generate-api-key` — create/revoke API keys
- `promote-version` — mark a prompt version as stable
- `delete-prompt` — soft delete a prompt
- `manage-team` — invite/remove team members
- `manage-provider-key` — CRUD for BYOK provider credentials
- `score-outputs` — LLM-as-judge evaluation
- `prompt-regression` — regression gate check
