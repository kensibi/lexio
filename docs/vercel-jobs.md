# Background jobs on Vercel

**Decision.** (a) Fan-out/retries: **Vercel Queues** (Python `vercel-queue` push subscriber), not Workflow: our jobs are
single-step, idempotent, fire-and-forget. Queues gives at-least-once delivery and `RetryAfter`; Vercel authenticates the
push callback (private generated function). (b) Schedules: the team is on **Hobby**, where Vercel crons can run only
once/day with +-59 min precision (sub-daily expressions fail the deploy), so **`vercel.json` has no `crons`**. Supabase
**pg_cron + pg_net** is the primary scheduler, calling `GET /internal/cron/{name}`. (Pro would allow per-minute crons.)
`QUEUE_BACKEND` defaults to `arq` (Redis worker) for local development; production sets `vercel`. Sources: vercel.com/docs/queues/python-sdk,
/docs/cron-jobs/usage-and-pricing, supabase.com/docs/guides/database/extensions/pg_net.

## Code map
- `app/queue.py`: `enqueue(name, **payload)`; backends `arq` (default) | `vercel` | `inline` (dev/tests only).
- `app/jobs/dispatch.py`: allowlist (`JOBS`, `CRON_JOBS`), payload check, ctx shim (`ctx["redis"].enqueue_job` -> `enqueue`).
- `app/queue_consumer.py`: `@subscribe(topic="lexio-jobs")`; unknown job/bad payload -> ack; other errors -> `RetryAfter`, dropped after 5 deliveries.
- `app/routes/internal.py`: `POST /internal/jobs/{name}`, `GET /internal/cron/{name}` (cron jobs only). Bearer auth vs
  `INTERNAL_JOB_SECRET` or `CRON_SECRET`: 401 missing, 403 wrong, 503 none configured, 404 unknown, 422 bad payload, 500 job error.
- Redis-dependent jobs return `skipped` when `REDIS_URL=none`. Rate-limit cache jobs have no API trigger (internal only).

## Env vars (names only)
`QUEUE_BACKEND=vercel`, `INTERNAL_JOB_SECRET` (bearer used by pg_cron; random >=32 chars, header-safe). `CRON_SECRET` is
only sent by Vercel's own cron and is unused here (still accepted if set). `vercel-queue` dependency, wiring via
`[[tool.vercel.subscribers]]` in `backend/pyproject.toml`.

## Scheduled jobs (all four live in Supabase `pg_cron`)

| Job | Schedule (UTC) | Created by |
|---|---|---|
| `lexio-send-notification` | every minute | SQL below (manual: it reads the Vault secret) |
| `lexio-refresh-model-configs` | 00, 06, 12, 18 h | SQL below (manual) |
| `lexio-daily-health-check` | 08:00 | migration `20260630000000_health_check_cron.sql` (calls the `health-check` Edge Function) |
| `lexio-retention-purge` | 03:15 | migration `20261128230000_retention_purge.sql` (calls SQL `private.purge_expired_outputs(5000)` directly, no HTTP) |

### Setup for the two HTTP jobs (human, Supabase SQL editor; NOT a migration, it references a secret)
```sql
create extension if not exists pg_cron;  create extension if not exists pg_net;
select vault.create_secret('<INTERNAL_JOB_SECRET value>', 'lexio_cron_secret');

select cron.schedule('lexio-send-notification', '* * * * *', $$
  select net.http_get(
    url := 'https://api.lexio.studio/internal/cron/send_notification',
    headers := jsonb_build_object('Authorization', 'Bearer ' ||
      (select decrypted_secret from vault.decrypted_secrets where name = 'lexio_cron_secret')),
    timeout_milliseconds := 30000) $$);

select cron.schedule('lexio-refresh-model-configs', '0 0,6,12,18 * * *', $$
  select net.http_get(
    url := 'https://api.lexio.studio/internal/cron/refresh_model_configs',
    headers := jsonb_build_object('Authorization', 'Bearer ' ||
      (select decrypted_secret from vault.decrypted_secrets where name = 'lexio_cron_secret')),
    timeout_milliseconds := 30000) $$);
```
- Rotate: `select vault.update_secret(id, '<new>') from vault.secrets where name='lexio_cron_secret';` and update the Vercel env var.
- Rollback: `select cron.unschedule('lexio-send-notification'); select cron.unschedule('lexio-refresh-model-configs');` (the other two are managed by migrations).
- Monitor: `select * from cron.job_run_details order by start_time desc limit 20;` (job ran) and
  `select id, status_code, error_msg, created from net._http_response order by created desc limit 20;` (HTTP result; kept 6h).
  Expect 200; 401/403 = secret mismatch; 503 = no secret set on Vercel. `refresh_model_configs` needs Redis, else returns `skipped`.
- URL: project has `ssoProtection: all_except_custom_domains`, so use the custom domain (`api.lexio.studio`), which is not
  protected. A `*.vercel.app` URL needs the header `x-vercel-protection-bypass: <Automation Bypass secret>` (add to
  `headers`) or the same value as a query param (docs: Protection Bypass for Automation, all plans). Bypass is not needed for the custom domain.
- `net.http_get` is only sent at transaction commit; pg_net's default timeout is 2s, hence the explicit 30s.

## Human provisioning (Vercel)
Set `QUEUE_BACKEND=vercel` and `INTERNAL_JOB_SECRET` (Production), enable Queues (beta), deploy, confirm topic
`lexio-jobs` shows a consumer.

## Smoke test
- [ ] `curl -i https://api.lexio.studio/internal/cron/send_notification` -> 401; wrong bearer -> 403; right bearer -> 200.
- [ ] `POST /sdk/comparisons` -> `pending` -> `running` -> `complete`; results and scores written; redelivery adds no duplicate rows.
- [ ] pending `notifications` row emailed within ~1 min; `net._http_response` shows 200s.

- [ ] End-to-end queue delivery: publish through the configured `QUEUE_BACKEND` (with `vercel`, topic `lexio-jobs`):
  ```
  curl -i -X POST https://api.lexio.studio/internal/enqueue/send_notification \
    -H "Authorization: Bearer $INTERNAL_JOB_SECRET"
  ```
  Expected `200 {"enqueued":"send_notification","backend":"vercel"}` (502 `{"detail":"enqueue failed"}` if publishing fails; 404 unknown job).
  Consumer logs (`queue job received` / `queue job succeeded`, payload keys only): project Logs filtered to function
  `_py_subscribers/app-queue__consumer`, plus Observability > Queues.

## Notes
The queue consumer and the `app/main.py` function coexist in production (comparisons and scoring run through the topic `lexio-jobs`). The subscriber function's `maxDuration` is not controlled by `vercel.json`; `run_comparison` resumes on redelivery (it skips models that already have stored results). The CLI's `vercel logs` does not return the consumer's log lines; use the Vercel dashboard (function `_py_subscribers/app-queue__consumer`).
