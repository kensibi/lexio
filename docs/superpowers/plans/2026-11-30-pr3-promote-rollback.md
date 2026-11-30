# PR "2" (spec section 3): Promote and Rollback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (chosen for this project) or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A CI/CD pipeline (or the MCP server, later) can promote a prompt version to live and roll back with one authenticated call, safely, repeatably and with a full audit trail, and webhooks announce the change.

**Architecture:** One SQL function per operation does the work atomically under a row lock (`private.promote_version_for_org`, `private.rollback_prompt_for_org`) and writes an immutable `promotion_events` row. A backend service layer (`app/services/promotion.py`) authorizes (key scope + prompt allowlist, or user role), applies idempotency, calls the function, audits, and enqueues webhooks. Thin REST routes, the dashboard route, and (later PRs) MCP all call that service.

**Tech Stack:** FastAPI, supabase-py (service role, RPC), Postgres (plpgsql, `pg_cron`), Vercel Queues, TypeScript and Python SDKs, Next.js (api-keys page).

**Spec:** `docs/superpowers/specs/2026-11-30-production-hardening-design.md` (section 3). This is plan 2 of 5 and builds on PR #99 (request tracing, now merged to `main`): it uses `app/tracing.py` (`current_request_id`) and `record_audit_event`'s automatic `request_id`.

## Global Constraints

- Branch `feat/promote-rollback` in its own worktree, created from `main` (PR #99 is merged). Never push to `main`.
- Schema changes only through `supabase/migrations/` (never applied to the remote by hand). A local database may be used for tests (`supabase start`, `supabase db reset --local`).
- A key from one org must never read or change another org's prompts; a prompt-scoped key must never touch another prompt. Cross-org and out-of-allowlist prompts return **404**, not 403.
- `promote` is a new key scope. The `admin` scope does **not** imply it. `write` does not imply it.
- Prompt template text never appears in logs, audit rows, webhook payloads or promotion events.
- Idempotency key format `^[A-Za-z0-9_.:-]{1,128}$`; responses stored 24 h; replay returns the stored response with header `Idempotent-Replayed: true`; same key with a different request body is **422**.
- Stale `expected_current_version` is **409** with body `{"error": "stale_expected_version", "current_version": <int|null>}`.
- Webhook event name is the existing `prompt.stable.updated` (allowed by the table constraint); payload field `action` is `promote` or `rollback`.
- Backend tests are not run in CI: run `cd backend && pytest` before the PR; all existing tests must still pass (currently 209 on `main`).
- Never commit `backend/.coverage`.

## Review Focus

- Org A key calls promote/rollback/history for org B's prompt id or slug: 404, nothing changed, nothing leaked (Task 3, Task 4 tests).
- A key limited to prompt X promotes prompt Y in the same org: 404 (Task 3 test). A key without `promote` (even with `admin`): 403 (Task 3 test).
- CI retries the same call: with the same `Idempotency-Key` it replays the stored response and promotes once; without a key, promoting the already-live version is `changed: false` and writes no event (Task 1 SQL test, Task 3 test).
- Pipeline verified version N, but someone promoted N+1 meanwhile: `expected_current_version=N` returns 409 and changes nothing (Task 1 SQL test, Task 4 test).
- Rollback when there is nothing to roll back to, or twice in a row: 409 `no_rollback_target`, never a silent toggle back to the bad version (Task 1 SQL test).
- A webhook URL that points at a private/loopback/link-local address, or a redirect to one, is never contacted (Task 5 tests).

---

## File Structure

- Create `supabase/migrations/20261130110000_promotions.sql`, `supabase/tests/promotions.sql` (local SQL assertions).
- Modify `backend/app/models/auth.py`, `backend/app/auth/api_key.py`, `backend/app/routes/dashboard/keys.py`, `backend/app/routes/dashboard/prompts.py` (promote route), `backend/app/routes/dashboard/webhooks.py` (URL validation), `backend/app/routes/sdk/__init__.py`, `backend/app/jobs/deliver_webhook.py`.
- Create `backend/app/services/promotion.py`, `backend/app/services/idempotency.py`, `backend/app/services/url_guard.py`, `backend/app/routes/sdk/promotions.py`.
- Modify `frontend/app/app/settings/api-keys/page.tsx`.
- Modify `sdk/typescript/src/{client,errors,types,cli,index}.ts`, `sdk/python/lexio/{client,errors,models,cli}.py` (+ `__init__.py`).
- Docs: `docs/ci-promotion.md` (new), `docs/architecture.md`, `docs/operations.md`, `docs/known-limitations.md`, `sdk/README.md`, `sdk/python/README.md`, `README.md` (REST API), `CLAUDE.md`.
- Tests: `backend/tests/test_promotion_service.py`, `test_promotion_routes.py`, `test_api_key_scopes.py`, `test_deliver_webhook.py`, `test_url_guard.py`, SDK tests next to each SDK's existing tests.

---

### Task 1: Migration and SQL functions (tested on a local database)

**Files:**
- Create: `supabase/migrations/20261130110000_promotions.sql`
- Create: `supabase/tests/promotions.sql`

**Interfaces:**
- Produces (SQL):
  - `api_keys`: constraint `api_keys_scopes_valid` replaced to allow `['read','write','admin','promote']`; new column `allowed_prompt_ids uuid[] NULL` (NULL = whole org; non-NULL must have `cardinality > 0`).
  - `private.promotion_events(id uuid pk, org_id uuid not null fk organisations on delete cascade, prompt_id uuid not null, kind text check in ('promote','rollback'), from_version_id uuid null, from_version_number int null, to_version_id uuid not null, to_version_number int not null, actor_type text check in ('user','api_key'), actor_id text, api_key_id uuid null, request_id text null, created_at timestamptz default now())`. No FKs to prompts/versions (history must survive deletion). Index `(prompt_id, created_at desc)`, `(org_id, created_at desc)`. RLS on, no policies, service role only (SELECT, INSERT).
  - `private.idempotency_keys(org_id uuid, key text, route text, request_hash text, status_code int, response jsonb, created_at timestamptz default now(), primary key (org_id, key, route))`; service role only; function `private.purge_idempotency_keys()` deleting rows older than 24 h, scheduled hourly (`lexio-idempotency-purge`, minute 45), idempotent unschedule-then-schedule like `20261130100000_api_request_log.sql`.
  - `private.promote_version_for_org(p_org_id uuid, p_prompt_id uuid, p_version_id uuid, p_actor_type text, p_actor_id text, p_api_key_id uuid, p_request_id text, p_expected_current_version int DEFAULT NULL, p_dry_run boolean DEFAULT false) RETURNS jsonb`
  - `private.rollback_prompt_for_org(p_org_id uuid, p_prompt_id uuid, p_to_version_number int, p_actor_type text, p_actor_id text, p_api_key_id uuid, p_request_id text, p_expected_current_version int DEFAULT NULL, p_dry_run boolean DEFAULT false) RETURNS jsonb`
  - Both return `{"changed": bool, "already_live": bool, "dry_run": bool, "prompt_id": uuid, "action": "promote"|"rollback", "from": {"id","version_number"}|null, "to": {"id","version_number"}, "event_id": uuid|null}`.
  - Errors are `RAISE EXCEPTION` with custom SQLSTATEs: `LX404` message `prompt_not_found`, `LX405` `version_not_found`, `LX409` `stale_expected_version` (DETAIL = current version number or empty), `LX410` `no_rollback_target`. All functions are `SECURITY DEFINER`, `SET search_path = private, pg_temp`, `REVOKE ALL ... FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE ... TO service_role`.
- Behaviour of both functions: `SELECT ... FROM private.prompts WHERE id = p_prompt_id AND organisation_id = p_org_id AND deleted_at IS NULL FOR UPDATE` (missing: `LX404`); target version must belong to the prompt (`LX405`); current live = the `is_stable` version; if `p_expected_current_version` is not NULL and differs from the live version number (or there is no live version): `LX409`; target already live: return `changed=false, already_live=true`, no event; `p_dry_run`: return what would change with `changed=false, dry_run=true`, no writes; otherwise `UPDATE prompt_versions SET is_stable=false WHERE prompt_id=...` then `is_stable=true` for the target, insert one `promotion_events` row, return `changed=true`. Labels are not touched (same as today's promote).
- Rollback target when `p_to_version_number` is NULL: the latest `promotion_events` row for the prompt whose `to_version_id` is the current live version; if its `kind` is `'promote'` and `from_version_id` is not NULL and that version still exists, that `from` version is the target; otherwise `LX410` (this also stops a second rollback from toggling back to the bad version). An explicit `p_to_version_number` is looked up in the prompt's versions (`LX405` if missing).

- [ ] **Step 1:** Write `supabase/tests/promotions.sql`: a `DO $$ ... $$` script that creates an org, user, two prompts (A with versions 1-3, B in another org), runs the functions as superuser, and `RAISE EXCEPTION`s on any failed assertion. Cases (one block each, named in `RAISE NOTICE`): promote v1 then v2 → live is v2, 2 events; promote v2 again → `already_live`, still 2 events; `expected_current_version` 1 while live is 2 → `LX409` and live unchanged; `dry_run` → no writes; org B calls with prompt A's id → `LX404` and A unchanged; rollback (default) after promoting v2 over v1 → live v1, `kind='rollback'` event; second rollback → `LX410`; rollback with explicit `to_version_number=3` works; rollback on a prompt that was never promoted → `LX410`; deleting version 1 then rolling back to it by default → `LX410`; concurrent safety is asserted by the row lock (`FOR UPDATE`) appearing in the function (no concurrent test); `api_keys` insert with scopes `{promote}` succeeds and `{bogus}` fails; `allowed_prompt_ids = '{}'` fails.
- [ ] **Step 2:** Start a local stack (`supabase start`, then `supabase db reset --local`). Run the script (`psql "$(supabase status -o env | ...DB_URL)" -f supabase/tests/promotions.sql`). Expected: fails, functions missing. If Docker/the stack cannot run or an old migration breaks the reset, write `Ruling: SQL untested locally — <reason>` in the ledger and continue with careful review; do not skip the script.
- [ ] **Step 3:** Write the migration as specified (including the purge function and cron job).
- [ ] **Step 4:** `supabase db reset --local` again and re-run the script. Expected: all assertions pass, no `ERROR`. Also run the PR #99 migration through the same reset and its manual check (backdate a row 31 days, `select private.purge_api_request_log();` returns 1) and ledger the result.
- [ ] **Step 5:** Commit `feat(promotions): promote/rollback SQL functions, promotion_events, idempotency_keys, promote scope`.

---

### Task 2: Key model, resolution and creation

**Files:**
- Modify: `backend/app/models/auth.py`, `backend/app/auth/api_key.py` (`_resolve_api_key` select and return), `backend/app/routes/dashboard/keys.py` (`GenerateKeyBody`, list and create)
- Test: `backend/tests/test_api_key_scopes.py`, extend nothing else

**Interfaces:**
- Produces: `ApiKeyContext.prompt_ids: list[str] | None = None`. `resolve_api_key` selects `allowed_prompt_ids` and sets `prompt_ids` (None when the column is NULL or missing in the row). `GenerateKeyBody` gains `allowed_prompt_ids: list[str] | None = None`. `VALID_SCOPES = frozenset({"read","write","admin","promote"})` in `keys.py`.

- [ ] **Step 1: Write failing tests** (`test_api_key_scopes.py`, using the mock style of `test_auth_tracing.py`): `test_resolve_api_key_sets_prompt_ids` (row with `allowed_prompt_ids: ["p1"]` → `ctx.prompt_ids == ["p1"]`); `test_resolve_api_key_null_allowlist_is_none`; `test_create_key_rejects_unknown_scope` (400, nothing inserted); `test_create_key_accepts_promote_scope_and_allowlist` (insert record contains `allowed_prompt_ids`); `test_create_key_rejects_foreign_prompt_id` (an id that is not in the caller's org → 400, nothing inserted); `test_create_key_rejects_empty_allowlist` (`[]` → 400); `test_list_keys_returns_allowed_prompt_ids`.
- [ ] **Step 2:** Run `cd backend && ../.venv-bt/bin/pytest tests/test_api_key_scopes.py -q --no-cov` (the venv is at the worktree root, recreate it per `docs/` notes if the worktree is new). Expected: FAIL.
- [ ] **Step 3:** Implement. Validation of prompt ids: one query on `private.prompts` filtered by `organisation_id` and `deleted_at IS NULL`; every id must be returned. The audit event for `api_key.create` includes `allowed_prompt_ids`.
- [ ] **Step 4:** Run the new tests and the full suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(keys): promote scope and per-prompt allowlist`.

---

### Task 3: Promotion service

**Files:**
- Create: `backend/app/services/promotion.py`, `backend/app/services/idempotency.py`
- Test: `backend/tests/test_promotion_service.py`

**Interfaces:**
- Consumes: Task 1 SQL functions (via `_service_client().schema("private").rpc(...)`), Task 2 `ApiKeyContext.prompt_ids`, `record_audit_event`, `current_request_id`.
- Produces (`app/services/promotion.py`):
  - `class PromotionError(Exception)` with `status_code: int`, `payload: dict` (the routes turn it into a response).
  - `resolve_prompt(db, org_id: str, ref: str) -> dict` returning `{"id","slug"}`: a UUID-shaped `ref` matches by id, otherwise by slug, always filtered by `organisation_id` and `deleted_at IS NULL`; missing → `PromotionError(404)`.
  - `authorize(ctx, prompt: dict) -> None`: `ApiKeyContext` needs `"promote"` in `scopes` else 403 `{"error":"missing_promote_scope"}`, and if `ctx.prompt_ids` is not None the prompt id must be in it else 404; `UserContext` needs role rank ≥ admin else 403. Order: resolve (404) → scope (403) → allowlist (404).
  - `async def promote(ctx, prompt_ref: str, *, version_id: str | None, version_number: int | None, expected_current_version: int | None, dry_run: bool) -> dict`: exactly one of `version_id`/`version_number` else `PromotionError(422)`; resolves the version in the prompt (404 if absent), calls `promote_version_for_org`, maps SQLSTATEs (`LX404`→404, `LX405`→404, `LX409`→409 with `current_version`), audits `prompt_version.promote` (before/after contain version numbers only) when `changed`, enqueues the webhook when `changed`.
  - `async def rollback(ctx, prompt_ref, *, to_version: int | None, expected_current_version: int | None, dry_run: bool) -> dict` (same mapping plus `LX410`→409 `{"error":"no_rollback_target"}`; audits `prompt_version.rollback`).
  - `async def history(ctx, prompt_ref, *, limit: int = 50) -> list[dict]`: `promotion_events` rows for the prompt (org-filtered), newest first, columns `id, kind, from_version_number, to_version_number, actor_type, actor_id, api_key_id, request_id, created_at`; requires `read`/`write`/`admin`/`promote` scope or member+ role; same 404 rules as `authorize` for the allowlist.
  - `async def notify_webhooks(org_id: str, prompt: dict, result: dict, ctx) -> None`: best-effort (never raises): for each active `webhooks` row of the org whose `events` contains `prompt.stable.updated`, `enqueue("deliver_webhook", webhook_id=..., event_type="prompt.stable.updated", payload={"prompt_id","slug","action","from_version","to_version","actor_type","request_id"})`.
- Produces (`app/services/idempotency.py`): `valid_key(key: str) -> bool`; `request_hash(route: str, body: dict) -> str` (sha256 of canonical JSON); `async def lookup(org_id, key, route, req_hash) -> dict | None` returning the stored `{status_code, response}`, raising `PromotionError(422, {"error":"idempotency_key_reused"})` when the key exists with a different hash; `async def store(org_id, key, route, req_hash, status_code, response) -> None` (`ON CONFLICT DO NOTHING`, never raises). Only 2xx results are stored.

- [ ] **Step 1: Write failing tests** with an in-memory fake DB like `FakeDb` in `test_trace_route.py` extended with `.rpc()` that records calls and returns/raises canned results (a `postgrest.exceptions.APIError`-like object with `.code` and `.message`): `test_authorize_key_without_promote_scope_403` (scopes `["read","write","admin"]`); `test_authorize_key_with_promote_scope_ok`; `test_authorize_key_outside_allowlist_404`; `test_authorize_user_member_403_admin_ok`; `test_cross_org_prompt_is_404` (fake DB only returns the prompt for org A; caller org B; assert RPC never called); `test_promote_calls_rpc_with_actor_and_request_id` (asserts `p_actor_type="api_key"`, `p_api_key_id`, `p_request_id` equals the current trace id); `test_promote_requires_exactly_one_version_selector`; `test_promote_stale_expected_version_maps_to_409_with_current_version`; `test_promote_audits_only_when_changed` and the audit payload has no key named like template text; `test_already_live_returns_changed_false_and_no_webhook`; `test_rollback_no_target_maps_to_409_no_rollback_target`; `test_notify_webhooks_enqueues_only_subscribed_active_hooks` and `test_notify_webhooks_swallows_enqueue_failure`; idempotency: `test_idempotency_replay_returns_stored_response`, `test_idempotency_same_key_different_body_is_422`, `test_idempotency_not_stored_for_errors`, `test_idempotency_invalid_key_rejected`.
- [ ] **Step 2:** Run `../.venv-bt/bin/pytest tests/test_promotion_service.py -q --no-cov`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement both modules as specified. `promote`/`rollback` take the idempotency step in the route (Task 4), not here.
- [ ] **Step 4:** Run the file and the full suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(promotions): promotion service with authorization, audit and webhook enqueue`.

---

### Task 4: REST routes and dashboard route

**Files:**
- Create: `backend/app/routes/sdk/promotions.py`; Modify: `backend/app/routes/sdk/__init__.py`, `backend/app/routes/dashboard/prompts.py:184-197` (`promote_version`)
- Test: `backend/tests/test_promotion_routes.py`; update `backend/tests/test_dashboard_routes.py` and `test_audit.py` if they assert the old promote behaviour

**Interfaces:**
- Consumes: Task 3 service and idempotency.
- Produces:
  - `POST /sdk/prompts/{prompt_ref}/promote` body `{"version_id"?: str, "version_number"?: int, "expected_current_version"?: int, "dry_run"?: bool}`; header `Idempotency-Key` optional. 200 body is the SQL result plus `"request_id"`. Dependency `get_any_context`.
  - `POST /sdk/prompts/{prompt_ref}/rollback` body `{"to_version"?: int, "expected_current_version"?: int, "dry_run"?: bool}`; same headers and body shape of response.
  - `GET /sdk/prompts/{prompt_ref}/promotions?limit=` → `{"data": [...]}`.
  - Dashboard `POST /prompts/{prompt_id}/versions/{version_id}/promote` now requires `require_role("admin")`, calls `promotion.promote(ctx, prompt_id, version_id=version_id, ...)` (so the UI promotes through the same function, writes `promotion_events`, and its response stays `{"promoted": True, "prompt_version_id": version_id}`).
  - `PromotionError` handler: routes catch it and return `JSONResponse(status_code, payload)`; every response carries the existing `X-Request-ID`.

- [ ] **Step 1: Write failing tests** (TestClient over a small app including the sdk router, `get_any_context` overridden, service functions patched where the test is about the route): `test_promote_route_happy_path_returns_result_and_request_id`; `test_promote_route_passes_selector_and_expectation`; `test_promote_replays_with_same_idempotency_key` (second call returns the stored body, service called once, header `Idempotent-Replayed: true`); `test_promote_idempotency_key_reuse_with_different_body_422`; `test_promote_invalid_idempotency_key_422`; `test_promote_forbidden_without_promote_scope_403`; `test_cross_org_promote_404`; `test_stale_expected_version_409_body`; `test_rollback_route_no_target_409`; `test_promotions_history_route_lists_events_for_own_org_only`; `test_dashboard_promote_requires_admin` (viewer and member → 403; admin → 200 and the service is called); `test_dashboard_promote_response_shape_unchanged`.
- [ ] **Step 2:** Run `../.venv-bt/bin/pytest tests/test_promotion_routes.py -q --no-cov`. Expected: FAIL.
- [ ] **Step 3:** Implement the routes; add `promotions` to `routes/sdk/__init__.py`.
- [ ] **Step 4:** Run the new file and the full suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(promotions): SDK promote/rollback/history routes; dashboard promote via shared service and admin role`.

---

### Task 5: Webhook delivery (hardened)

**Files:**
- Create: `backend/app/services/url_guard.py`
- Modify: `backend/app/jobs/deliver_webhook.py` (rewrite body), `backend/app/routes/dashboard/webhooks.py` (validate URL on create)
- Test: `backend/tests/test_url_guard.py`, `backend/tests/test_deliver_webhook.py`

**Interfaces:**
- Produces:
  - `class UnsafeUrl(ValueError)`; `def assert_public_https_url(url: str) -> None`: scheme must be `https`, hostname present, no userinfo; every address from `socket.getaddrinfo` must be globally routable (reject private, loopback, link-local, multicast, reserved, unspecified, and IPv4-mapped IPv6 of those); raises `UnsafeUrl`.
  - `deliver_webhook(ctx, webhook_id: str, event_type: str, payload: dict) -> dict` keeps its signature. Per attempt (`ctx.get("delivery", {"count": 1, "max": 1})`): load the webhook (`id, url, signing_secret, is_active`; inactive or missing → `{"skipped": ...}`); `assert_public_https_url`; body `{"event", "data": payload, "timestamp"}` as compact JSON; headers `X-Lexio-Event`, `X-Lexio-Delivery` (uuid), `X-Lexio-Timestamp` (unix seconds), `X-Lexio-Signature: sha256=<hmac(secret, f"{timestamp}.{body}")>`; `httpx.AsyncClient(timeout=10, follow_redirects=False)`. Insert one `webhook_deliveries` row per attempt with the **real** columns (`webhook_id, event_type, payload, response_status, latency_ms, attempt_number, delivered_at | failed_at, error_message`), update `webhooks.last_triggered_at` on success. Outcomes: 2xx → delivered; 3xx/network error/5xx/408/429 → raise `WebhookDeliveryFailed` while `count < max` (so the queue consumer retries with its backoff), otherwise return `{"status":"failed"}`; other 4xx → return `{"status":"failed"}` without raising (permanent); `UnsafeUrl` → record failed attempt, return without raising.

- [ ] **Step 1: Write failing tests**: `test_url_guard.py`: parametrized rejects (`http://x.com`, `https://127.0.0.1`, `https://10.0.0.5`, `https://169.254.169.254/latest`, `https://[::1]`, `https://[::ffff:10.0.0.1]`, `https://user:pw@example.com`, a hostname that resolves (patched `getaddrinfo`) to a private address, a hostname with one public and one private address) and accepts (`https://example.com` patched to a public IP). `test_deliver_webhook.py` (httpx patched via `httpx.MockTransport` or `respx`-style patching of `AsyncClient`, fake DB): success records a delivered row with the real column names and updates `last_triggered_at`; the signature equals `hmac(secret, f"{ts}.{body}")` and the timestamp header is present; 500 on attempt 1 of 5 raises `WebhookDeliveryFailed` and records `failed_at`; 500 on attempt 5 returns failed without raising; 410 returns failed without raising; a 302 response is not followed (no second request) and counts as a failed attempt; an unsafe URL makes no HTTP request; inactive webhook is skipped; the payload posted contains no template text key. Webhook create route rejects `http://` and private-address URLs with 400.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement. `WebhookDeliveryFailed` lives in `deliver_webhook.py`; `queue_consumer.py` already retries any exception with backoff, so no change there. Remove the ARQ `deliver_webhook.retry = 3` attribute only if it breaks nothing in `worker_settings`.
- [ ] **Step 4:** Run both files and the full suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat(webhooks): SSRF-guarded, signed, retried webhook delivery`.

---

### Task 6: Frontend: promote scope and prompt restriction on API keys

**Files:**
- Modify: `frontend/app/app/settings/api-keys/page.tsx` (type `Scope`, `scopeStyle`, the create dialog, the table)

**Interfaces:**
- Consumes: Task 2 (`POST /keys` accepts `scopes` including `promote` and `allowed_prompt_ids`; `GET /keys` returns `allowed_prompt_ids`).
- Produces: a `promote` scope checkbox (with a one-line explanation: "can change which version is live"), shown only when selected a second control "Restrict to prompts" (multi-select populated from the `api.my_prompts` view, default "all prompts in this org"), the `promote` badge style, and a "N prompts" badge when `allowed_prompt_ids` is set.

- [ ] **Step 1:** Implement the changes following the existing component patterns on that page.
- [ ] **Step 2:** Run `cd frontend && npm run lint && npx tsc --noEmit`. Expected: no new errors versus the base branch.
- [ ] **Step 3:** If the dev server can run (`NEXT_PUBLIC_*` set), open the page and create a key with `promote` and one prompt; otherwise ledger `Ruling: UI not exercised in a browser — <reason>`.
- [ ] **Step 4:** Commit `feat(frontend): promote scope and prompt restriction when creating API keys`.

---

### Task 7: TypeScript SDK and CLI

**Files:**
- Modify: `sdk/typescript/src/client.ts` (request headers support, new methods), `errors.ts`, `types.ts`, `cli.ts`, `index.ts`
- Test: next to the SDK's existing tests (find them first; if the SDK has none, add `sdk/typescript/test/promotions.test.ts` using Node's built-in test runner with a stubbed `fetch`)

**Interfaces:**
- Produces: `LexioConflictError extends LexioError` with `code: string` and `currentVersion?: number`; `LexioClient.promote(slug: string, opts: { version: number; expectCurrentVersion?: number; dryRun?: boolean; idempotencyKey?: string }): Promise<PromotionResult>`; `rollback(slug, opts?: { toVersion?: number; expectCurrentVersion?: number; dryRun?: boolean; idempotencyKey?: string })`; `listPromotions(slug, opts?: { limit?: number }): Promise<PromotionEvent[]>`. `PromotionResult` mirrors the REST result in camelCase (`changed, alreadyLive, dryRun, action, from, to, requestId`). `request()` accepts an optional `headers` argument; when the caller gives no `idempotencyKey`, `promote`/`rollback` generate one (`crypto.randomUUID()`) once per call so the SDK's own retries are safe. 409 → `LexioConflictError` (before the generic 4xx handling). CLI: `lexio promote <slug> --version N [--expect M] [--dry-run] [--idempotency-key K]` and `lexio rollback <slug> [--to N] [--expect M] [--dry-run]`; exit code 0 on success/no-op, 3 on conflict (stale or no rollback target), 1 otherwise; prints the new live version and the `request_id`.

- [ ] **Step 1: Write failing tests**: `promote` posts to `/sdk/prompts/<slug>/promote` with `Idempotency-Key`, `{version_number, expected_current_version, dry_run}` and returns camelCased result; a retried (503 then 200) `promote` sends the **same** idempotency key both times; 409 maps to `LexioConflictError` with `currentVersion`; `rollback` without `toVersion` sends no `to_version`; the CLI exits 3 on conflict (stub client).
- [ ] **Step 2:** Run `cd sdk/typescript && npm test` (or the runner the SDK uses). Expected: FAIL.
- [ ] **Step 3:** Implement; `npm run typecheck` and `npm run build` must pass. Do not bump the package version (release is a separate step).
- [ ] **Step 4:** Run tests, typecheck, build. Expected: PASS.
- [ ] **Step 5:** Commit `feat(sdk-ts): promote, rollback, listPromotions and CLI commands`.

---

### Task 8: Python SDK and CLI

**Files:**
- Modify: `sdk/python/lexio/client.py` (sync and async clients), `errors.py`, `models.py`, `cli.py`, `__init__.py`
- Test: `sdk/python/tests/` (follow existing files; add `test_promotions.py`)

**Interfaces:**
- Produces: `LexioConflictError(LexioError)` with `code` and `current_version`; `LexioClient.promote(slug, *, version, expect_current_version=None, dry_run=False, idempotency_key=None) -> PromotionResult`, `rollback(slug, *, to_version=None, expect_current_version=None, dry_run=False, idempotency_key=None)`, `list_promotions(slug, *, limit=50)`; the same on `AsyncLexioClient`. `PromotionResult` dataclass with snake_case fields. Auto-generated `uuid4` idempotency key per call, reused by the SDK's retries. CLI `lexio promote <slug> --version N [--expect M] [--dry-run]`, `lexio rollback <slug> [--to N] [--expect M]` with the same exit codes as Task 7.

- [ ] **Step 1: Write failing tests** mirroring Task 7's cases using `httpx.MockTransport`.
- [ ] **Step 2:** Run `cd sdk/python && pytest -q`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `cd sdk/python && pytest -q`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(sdk-py): promote, rollback, list_promotions and CLI commands`.

---

### Task 9: Docs and full verification

**Files:**
- Create: `docs/ci-promotion.md`
- Modify: `docs/architecture.md`, `docs/operations.md`, `docs/known-limitations.md`, `README.md`, `sdk/README.md`, `sdk/python/README.md`, `CLAUDE.md`

- [ ] **Step 1:** Write `docs/ci-promotion.md`: creating a promote-scoped key (optionally restricted to prompts), the three endpoints with curl examples, idempotency and `expected_current_version`, exit codes, a GitHub Actions example (verify, then `lexio promote <slug> --version $VERSION --expect $CURRENT`), how to verify webhook signatures (recompute `hmac(secret, f"{X-Lexio-Timestamp}.{body}")`, reject timestamps older than 5 minutes), and the audit/trace trail (`GET /sdk/trace/{request_id}`, `GET /sdk/prompts/{id}/promotions`).
- [ ] **Step 2:** Update the other docs: architecture (promotion flow, new tables and functions, webhook delivery), operations (purge job `lexio-idempotency-purge`), known-limitations (remove "Webhooks are never delivered"; add: webhook delivery checks the URL's DNS at send time so a rebinding race remains possible; rollback has no automatic target after a rollback), README REST API table, both SDK READMEs, `CLAUDE.md` (key scopes, `promotion_events`, the "Webhooks are never delivered" constraint line, SDK endpoint table).
- [ ] **Step 3:** Run `cd backend && ../.venv-bt/bin/pytest -q`, `cd sdk/typescript && npm run typecheck && npm run build`, `cd sdk/python && pytest -q`, `cd frontend && npm run lint && npx tsc --noEmit`. Expected: all green; record counts in the ledger.
- [ ] **Step 4:** Smoke-test the real app with a stubbed DB the way PR #99's smoke script did: a key without `promote` gets 403, an unknown prompt 404, a bad `Idempotency-Key` 422, and every response carries `X-Request-ID`.
- [ ] **Step 5:** Commit `docs: CI promotion guide, webhooks and promotion flow`; push and open the PR.
