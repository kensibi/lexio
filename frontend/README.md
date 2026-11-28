# Lexio frontend

Next.js 16 (App Router, Turbopack) + React 19 + Tailwind CSS 4 + shadcn/ui. Deployed to Vercel as the project `lexio` at [lexio.studio](https://lexio.studio).

This app talks to two backends:

- **Supabase** directly (`@supabase/ssr`) for auth and for reading RLS-scoped `api.my_*` views.
- **The Lexio API** (`https://api.lexio.studio`, FastAPI in `../backend`) for all mutations, through `lib/api.ts → callFunction()`.

See [`CLAUDE.md`](CLAUDE.md) in this folder for the route map, components and design rules, and [`../docs/architecture.md`](../docs/architecture.md) for the whole system.

## Run locally

```bash
cd frontend
npm install
npm run dev          # http://localhost:3000 (Turbopack)
```

Required environment variables (`.env.local`):

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://onrhakwmnrvaushraxfv.supabase.co` (the Supabase project URL, **not** a custom domain) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the project's publishable (anon) key |
| `NEXT_PUBLIC_LEXIO_API_URL` | `http://localhost:8000` for a local backend, or `https://api.lexio.studio` |

`NEXT_PUBLIC_*` values are inlined at build time, so redeploy after changing them in Vercel. `npm run build` needs them set, otherwise prerendering `/reset-password` fails.

## Checks

```bash
npm run lint
npx tsc --noEmit
npm run build
```

`npm run lint` currently reports one known error (`set-state-in-effect` in `app/(auth)/login/page.tsx`).

## Deploying

Do not run `vercel` for production by hand. Merging to `main` runs `.github/workflows/deploy-production.yml`, which deploys this folder with `cd frontend && vercel --prod` and then health-checks `https://lexio.studio/login` and `/privacy`. Vercel's own Git integration is disabled on purpose (root `vercel.json`): the Vercel project's Root Directory is `.`, so Git-triggered builds would fail.
