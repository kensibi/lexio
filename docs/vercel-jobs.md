# Background jobs on Vercel (phase 3)

**Decision.** (a) Fan-out/retries: **Vercel Queues** (Python `vercel-queue` push subscriber), not Workflow. Our jobs are
single-step, idempotent, fire-and-forget; Workflow's durable multi-step/sleep/hooks adds nothing. Queues gives
at-least-once delivery, retries (`RetryAfter`), and Vercel authenticates the push callback (private generated function),
so no public consumer route is needed. (b) Schedules: **vercel.json `crons`** -> `GET /internal/cron/{name}` with
`Authorization: Bearer $CRON_SECRET`. Every-minute `send_notification` needs the **Pro plan** (Hobby: once/day only, deploy
fails otherwise). Fallback: Supabase `pg_cron` + `pg_net` calling the same endpoint. VM stays on ARQ (`QUEUE_BACKEND` unset).
Sources: vercel.com/docs/queues/python-sdk, vercel.com/docs/cron-jobs/manage-cron-jobs, /docs/cron-jobs/usage-and-pricing.

## Code map
- `app/queue.py`: `enqueue(name, **payload)`; backends `arq` (default) | `vercel` | `inline` (dev/tests only).
- `app/jobs/dispatch.py`: allowlist (`JOBS`, `CRON_JOBS`), payload signature check, ctx shim (`ctx["redis"].enqueue_job` -> `enqueue`).
- `app/queue_consumer.py`: `@subscribe(topic="lexio-jobs")`; unknown job/bad payload -> ack (no retry); other errors ->
  `RetryAfter` (5s*2^n, max 300s) until 5 deliveries, then dropped with an error log.
- `app/routes/internal.py`: `POST /internal/jobs/{name}` (manual/ops, all jobs), `GET /internal/cron/{name}` (cron only).
  401 no/malformed bearer, 403 wrong secret, 503 no secret configured (fail closed), 404 unknown, 422 bad payload, 500 job error.
- `rate-limit/cache` jobs (`refresh_rate_limit_cache`, `bust_rate_limit_cache`) have no API trigger; exposed as internal jobs only.
  Redis-dependent jobs return `skipped` when `REDIS_URL=none`.

## Env vars (names only)
`QUEUE_BACKEND` (`vercel` on Vercel; unset on VM), `CRON_SECRET` (Vercel sends it to crons), `INTERNAL_JOB_SECRET`
(optional, for manual calls; either secret is accepted). Queue auth uses Vercel OIDC automatically (`VERCEL_QUEUE_TOKEN` optional override).

## Wiring
- `backend/pyproject.toml`: `[[tool.vercel.subscribers]] entrypoint = "app.queue_consumer"` (no `experimentalTriggers` needed for Python).
- `backend/vercel.json`: `crons` for `refresh_model_configs` (`0 0,6,12,18 * * *`) and `send_notification` (`* * * * *`).
- Added dependency `vercel-queue` (~96 KB wheel plus small `vercel-oidc/headers/internal-core`; httpx already present).

## Human provisioning
1. Vercel project: Pro plan; set `QUEUE_BACKEND=vercel`, `CRON_SECRET` (random >=16 alnum chars), Production env; enable Queues (beta) on the project.
2. Deploy, then confirm in dashboard: Queues topic `lexio-jobs` has a consumer; Schedules tab lists 2 crons.
3. Cron runs only on Production deployments; redeploy after changing `CRON_SECRET`.
4. Fallback if not on Pro: remove the `send_notification` cron and create a `pg_cron` job using `net.http_get` to
   `https://<api>/internal/cron/send_notification` with the bearer header (store the secret in Supabase Vault).

## Smoke test
- [ ] `curl -i <api>/internal/cron/send_notification` -> 401; with wrong bearer -> 403; with `CRON_SECRET` -> 200.
- [ ] `POST /sdk/comparisons` -> row `pending` -> `running` -> `complete`; `comparison_results` rows appear; scores written.
- [ ] Queue dashboard shows message acked; redelivery of same message adds no duplicate result rows.
- [ ] A pending `notifications` row is emailed within ~1 minute.

## Caveats (unverified without a deploy)
Function `maxDuration` of the generated subscriber function is not controlled by `vercel.json` here (docs do not say);
`run_comparison` with many slow models may exceed 300s: it resumes on redelivery (skips models with stored results).
Cron delivery is best effort and can duplicate; `send_notification` claims rows atomically so duplicates are safe.
