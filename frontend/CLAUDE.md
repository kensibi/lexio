@AGENTS.md

# Lexio Frontend — Agent Context

## What this app is
Lexio is a SaaS prompt management platform (live at https://lexio.studio). Core features:
- **Prompt versioning** — immutable versions, `draft` → `stable` promotion
- **Multi-model comparison** — run one prompt across models with the organisation's own provider keys
- **LLM-as-judge scoring** — per-criterion scores when evaluation criteria are supplied
- **Team workspaces** — API keys, provider (BYOK) keys, invite/remove members. Billing UI is intentionally disabled (free plan only).

## Stack
- **Next.js 16** (App Router, Turbopack) + **React 19**
- **Tailwind CSS 4** + **shadcn/ui** components
- **Supabase** (Postgres, Auth) via `@supabase/ssr` for sign-in and reads
- **Python FastAPI backend** (`../backend`, `https://api.lexio.studio`) for all mutations
- **TypeScript** throughout

There are no Supabase Edge Functions on the request path; the frontend never calls them.

## Running locally
```bash
cd frontend
# .env.local needs:
# NEXT_PUBLIC_SUPABASE_URL=https://onrhakwmnrvaushraxfv.supabase.co   (project URL, not a custom domain)
# NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=...
# NEXT_PUBLIC_LEXIO_API_URL=http://localhost:8000   (or https://api.lexio.studio)
npm run dev        # :3000
npx tsc --noEmit   # type-check
npm test           # vitest unit tests (config vitest.config.mts)
npm run lint       # one known pre-existing error in app/(auth)/login/page.tsx
```
Unit tests cover the pure helpers in `lib/prompts.ts` (slugify, slug validation, variable extraction, New Prompt validation). The New Prompt page keeps its state in `hooks/useNewPromptForm.ts` and renders from `components/prompts/new/*`.

`NEXT_PUBLIC_*` values are baked in at build time; `npm run build` fails without them.

## Design system
Theme: **dark technical** — deep `#0b0e14` background, `#00d4a8` teal primary, monospace accents.

CSS variables of note:
- `--primary`: `#00d4a8` (teal) — buttons, active states, links
- `--background`: `#0b0e14`
- `--layer-lowest/low/base/high`: surface depth system
- `--panel-border`: subtle border color
- `--text-soft/subtle`: muted text hierarchy

Prefer the CSS variables over hardcoded hex values. Some existing screens (API keys, prompt detail) still use a violet accent for primary actions; new work should use the teal primary.

## Route map
| Route | Auth | File |
|---|---|---|
| `/` | Public | `app/page.tsx` — marketing landing page |
| `/login`, `/signup`, `/reset-password` | Public | `app/(auth)/*/page.tsx` — email/password, Google and GitHub sign-in |
| `/callback` | Public | `app/(auth)/callback/route.ts` — OAuth code exchange, then `/app/prompts` |
| `/privacy`, `/terms` | Public | `app/privacy/page.tsx`, `app/terms/page.tsx` (shared `components/legal/LegalLayout.tsx`, contact in `lib/legal.ts`) |
| `/provisioning` | Public | legacy stub: nothing links to it, and it always shows "provisioning timed out" after 15 s (its readiness poll is a TODO). Workspaces are created instantly by a database trigger, so it can be removed. |
| `/prompts`, `/prompts/[slug]` | Public | redirect to `/app/prompts` |
| `/app/dashboard` | Protected | `app/app/dashboard/page.tsx` |
| `/app/prompts`, `/app/prompts/new`, `/app/prompts/[slug]` | Protected | prompt list, create, detail (versions, promote) |
| `/app/compare`, `/app/compare/[id]` | Protected | start and view comparisons |
| `/app/usage` | Protected | analytics and rate-limit panel |
| `/app/api-usage` | Protected | API calls made with the org's keys: succeeded/failed, causes, by key/prompt/endpoint/SDK version (`components/usage/*`, recharts; reads `GET dashboard/usage`) |
| `/app/audit` | Protected | audit log (merges `my_audit_log` and `my_audit_events`) |
| `/app/docs` | Protected | in-app docs |
| `/app/settings/api-keys`, `/provider-keys`, `/team`, `/billing` | Protected | settings pages (billing is disabled/placeholder) |

The session guard is `proxy.ts` (redirects logged-out visitors from `/app*` to `/login`, and logged-in visitors away from the auth pages) plus `app/app/layout.tsx`.

## Key components
| File | Role |
|---|---|
| `components/layout/AppShell.tsx` | Client shell: sidebar state, renders Sidebar + TopBar |
| `components/layout/Sidebar.tsx` | Navigation and the account menu (settings, sign out) |
| `components/layout/TopBar.tsx` | Breadcrumbs, ⌘K search, "New" action |
| `components/layout/CommandPalette.tsx` | ⌘K modal |
| `components/layout/OnboardingWizard.tsx` | First-run guide (completion flag in `localStorage`) |
| `components/layout/PageHeader.tsx` | Reusable page title + actions |
| `components/shared/RateLimitBanner.tsx`, `Sparkline.tsx` | Rate-limit notice, mini chart |
| `components/legal/LegalLayout.tsx` | Layout for `/privacy` and `/terms` |
| `components/ui/*` | shadcn/ui primitives |

## API layer
All backend calls go through `lib/api.ts → callFunction(name, body, method?)`, which prepends `NEXT_PUBLIC_LEXIO_API_URL` and sends the Supabase session JWT as `Authorization: Bearer`. The backend is the Python FastAPI app, not Supabase Edge Functions.

**Reads** go straight to Supabase through RLS-scoped views in the `api` schema (`createClient()` from `lib/supabase.ts`):
`my_prompts`, `my_prompt_versions`, `my_comparisons`, `my_comparison_results`, `my_api_keys`, `my_organisation`, `my_team_members`, `my_usage_summary`, `my_audit_log`, `my_audit_events` (owner/admin only), `available_models`.

**Mutations** go through `callFunction()`:
- `dashboard/prompts` (create), `dashboard/prompts/:id` (update/delete), `dashboard/prompts/:id/versions` (list with decrypted `template_text`, create), `dashboard/prompts/:id/versions/:vid/promote`
- `dashboard/keys`, `dashboard/keys/:id` (API keys; revoke failures are shown in the dialog)
- `dashboard/provider-keys`, `dashboard/provider-keys/:provider` (BYOK keys)
- `dashboard/team/invite`, `dashboard/team/:id`
- `dashboard/suggestions/generate`, `…/:id/apply`, `…/:id/feedback`
- `sdk/comparisons` (start a comparison)

Prompt templates are never read from the plain `user_prompt_template` column (it is always empty): the detail page gets `template_text` from `GET dashboard/prompts/:id/versions`.

## Mobile responsiveness
- Sidebar is a slide-in drawer on `< md` breakpoints
- Metric grids: `grid-cols-2 lg:grid-cols-4`
- Compare page stacks on mobile; tables use `overflow-x-auto`; auth pages hide the left panel on mobile
