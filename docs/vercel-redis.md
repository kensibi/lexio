# Redis on Vercel (Upstash)

## What Redis is used for
- API path: per-key rate limit (`lx:<env>:rl:<hash>:<minute>`, middleware/rate_limit.py) and quota check (`lx:<env>:quota:<org>`, GET only, routes/sdk/tests.py).
- Job side: `lx:<env>:limits:<org>` cache (SET EX / DEL) and the active model-config cache `lx:<env>:models:active` (24 h TTL), both in `jobs/cache.py`.
- Redis is **not** the production job queue: production uses Vercel Queues (`QUEUE_BACKEND=vercel`, see `vercel-jobs.md`). Redis is the queue only when `QUEUE_BACKEND=arq` (local/dev worker).
- Redis is optional: `REDIS_URL=none` disables it; every API use fails open.

## Commands used (all supported by Upstash over TCP/TLS)
GET, SET EX, DEL, INCR + EXPIRE inside MULTI/EXEC (rate limit, one round trip, atomic). No pubsub, WATCH, Lua or blocking commands in the API path. ARQ (only with `QUEUE_BACKEND=arq`) uses lists/zsets/hashes and blocking-style polling.
Upstash supports the Redis protocol up to 8.4 (https://upstash.com/docs/redis/overall/compatibility).

## Env vars
- `REDIS_URL`: wins if set (`none` disables). Else falls back, in order, to `KV_URL`, `REDIS_HOST_REDIS_URL`, `REDIS_HOST_KV_URL` (rediss://).
- If the integration is installed with the `REDIS_HOST_` prefix, it injects `REDIS_HOST_REDIS_URL`, `REDIS_HOST_KV_URL`, `REDIS_HOST_KV_REST_API_URL`, `REDIS_HOST_KV_REST_API_TOKEN`, `REDIS_HOST_KV_REST_API_READ_ONLY_TOKEN` (no plain `KV_URL`/`REDIS_URL`); only the two TCP URLs are used.
- Unprefixed install (names per Upstash/Vercel KV migration; confirm in project settings): `KV_URL`, `REDIS_URL`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`. Only the TCP URL is used; REST vars are ignored.
- Optional tuning: `REDIS_SOCKET_TIMEOUT` (2.0), `REDIS_CONNECT_TIMEOUT` (2.0), `REDIS_HEALTH_CHECK_INTERVAL` (30), `REDIS_MAX_CONNECTIONS` (5 on Vercel, unbounded elsewhere), `REDIS_POOL_TIMEOUT` (2.0; blocking pool waits this long for a free connection, then fails open).

## Provisioning (human)
1. Vercel dashboard -> Marketplace -> Upstash Redis -> Install, create database (region near dub1).
2. Connect to project `lexio-backend`, environments Preview + Production.
3. Check Settings -> Environment Variables for the names above; redeploy.
4. Make sure no stale `REDIS_URL=none` override remains on those environments.

## Smoke test
- [ ] `GET /health` is 200 with Redis connected.
- [ ] Send 61 requests/min with one API key: request 61 returns 429 + `Retry-After: 60`.
- [ ] In Upstash Data Browser, `lx:production:rl:*` exists with TTL <= 120.
- [ ] `SET lx:production:quota:<org_id> 0` -> `POST /sdk/tests` returns 429; DEL the key -> works.
- [ ] Set a bad `REDIS_URL`: API still returns 200 (fail-open).
