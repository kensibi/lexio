# DNS Configuration

**Registrar and DNS host:** Squarespace Domains · **Root domain:** `lexio.studio`

Records as observed on 2026-11-28. Vercel's values can change; when adding a domain, use the records Vercel shows for that project.

| Host | Type | Points to | Purpose |
|---|---|---|---|
| `@` (`lexio.studio`) | `A` | `216.198.79.1` (Vercel) | Frontend, Vercel project `lexio` |
| `www` | `CNAME` | project-specific `*.vercel-dns-017.com` (Vercel) | Frontend alias |
| `api` | `CNAME` | project-specific `*.vercel-dns-017.com` (Vercel) | Backend, Vercel project `lexio-backend` |
| `resend._domainkey` | `TXT` | DKIM public key from Resend | Email signing (Resend) |
| `send` | `CNAME` / `MX` | Resend's mail hosts | Return path and bounces (Resend) |
| `rsend` | `CNAME` | Resend's tracking host | Resend |
| `@` | `TXT` | `v=spf1 -all` | Root SPF (the root domain sends no mail itself) |
| `app` | `CNAME` | `onrhakwmnrvaushraxfv.supabase.co` | **Inactive**: see below |

Squarespace strips the root domain from host names: enter `_acme-challenge.app`, not `_acme-challenge.app.lexio.studio`.

## Vercel domains

- Project `lexio` (team `skenthottils-projects`): `lexio.studio` and `www.lexio.studio`.
- Project `lexio-backend`: `api.lexio.studio`.
- Add a domain with `vercel domains add <domain> <project>` or in the project's Domains settings. Vercel verifies DNS automatically (allow up to 48 hours to propagate).
- The backend project has SSO protection on `*.vercel.app` URLs but not on custom domains, so scheduled jobs and health checks must use `api.lexio.studio`.

## Resend

Resend sends product and auth email from `notifications@lexio.studio`. The DKIM TXT and the `send` / `rsend` records come from the Resend dashboard (Domains); do not edit them by hand. Sender and SMTP settings are in [`notification-emails.md`](notification-emails.md).

## `app.lexio.studio` (inactive Supabase custom domain)

`app.lexio.studio` was set up as a Supabase custom domain (CNAME to the project host plus a `_acme-challenge.app` TXT record) and once served Supabase Auth and the API. The custom domain is no longer active: the host resolves, but the TLS handshake fails. Consequences:

- Everything must use the project URL `https://onrhakwmnrvaushraxfv.supabase.co` (including the frontend's `NEXT_PUBLIC_SUPABASE_URL`).
- The Supabase redirect allow-list may still contain `https://app.lexio.studio/**`; it is harmless.
- To clean up, delete the `app` CNAME and the `_acme-challenge.app` TXT record in Squarespace. To bring the custom domain back instead, re-enable it in Supabase → Project Settings → Custom Domains (a paid add-on), then switch `NEXT_PUBLIC_SUPABASE_URL` and the OAuth provider callback URLs to it and redeploy.
