# Documentation index

| Doc | What it covers |
|---|---|
| [`architecture.md`](architecture.md) | How the system works: components, auth, data model, request and job flows, schedules |
| [`operations.md`](operations.md) | Deploy pipeline, change workflow, SDK releases, auth provider setup, monitoring, troubleshooting |
| [`known-limitations.md`](known-limitations.md) | Current gaps and bugs, each with how it was established |
| [`vercel-jobs.md`](vercel-jobs.md) | Vercel Queues consumer, internal cron routes, pg_cron setup |
| [`vercel-redis.md`](vercel-redis.md) | What Redis (Upstash) is used for and its environment variables |
| [`notification-emails.md`](notification-emails.md) | Auth emails and product notification delivery |
| [`dns-configuration.md`](dns-configuration.md) | DNS records for Vercel, Resend and the inactive Supabase custom domain |
| [`branch-protection.md`](branch-protection.md) | Required GitHub settings for `main` |

Elsewhere: [`../README.md`](../README.md) (product and REST API), [`../CLAUDE.md`](../CLAUDE.md) (developer commands and conventions), [`../sdk/README.md`](../sdk/README.md) (SDK reference), [`../ops/README.md`](../ops/README.md) (secret rotation), [`../frontend/CLAUDE.md`](../frontend/CLAUDE.md) (frontend routes and components).

Superseded planning and implementation logs (June 2026) were removed on 2026-11-28; they remain in git history.
