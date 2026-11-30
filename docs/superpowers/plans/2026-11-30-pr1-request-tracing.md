# PR 1: Request Tracing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every request, audit event and queue job carries one `request_id`, and every request (including rejected ones) is persisted for 30 days and retrievable through a trace endpoint.

**Architecture:** A pure-ASGI middleware (outermost) owns a mutable per-request `TraceState` held in a `contextvar`. Auth code fills in the actor. After the response is sent, the middleware writes a JSON log line and one `private.api_request_log` row. Audit events and queue envelopes read the id from the contextvar; the queue consumer restores it.

**Tech Stack:** FastAPI/Starlette (pure ASGI), supabase-py (service client), pytest, Postgres + `pg_cron`.

**Spec:** `docs/superpowers/specs/2026-11-30-production-hardening-design.md` (section 1). This is plan 1 of 5; later PRs (promote, usage dashboard, MCP, health check) get their own plans.

## Global Constraints

- Branch `feat/request-tracing` in its own git worktree (`superpowers:using-git-worktrees`); never commit to `main`.
- `X-Request-ID`: accept only `^[A-Za-z0-9_-]{1,64}$`, otherwise generate a UUID4 string.
- Never log or store request bodies, query strings, the `Authorization`/`x-api-key` values (only the 16-char key prefix), or prompt template text.
- Recording must never change or delay the response, and must swallow all errors.
- Retention 30 days via `pg_cron`; schema change only through a migration in `supabase/migrations/` (never applied by hand).
- Backend tests are not run in CI: run `cd backend && pytest` before the PR; all existing tests must still pass.
- Table lives in `private`; RLS enabled with no policies (service role only).

## Review Focus

- Client sends `X-Request-ID` containing a newline, spaces or 500 chars: replaced by a generated UUID, header and logs stay clean (Task 2 test).
- Handler raises an unhandled exception: the response is the existing 500 JSON, still carries `X-Request-ID`, and a status-500 row is recorded (Task 2 test).
- Rate limiter returns 429 / auth returns 401 with a bad key: both are recorded, the 401 with `key_prefix` and null `org_id` (Task 2 and 3 tests).
- The `request_log` insert raises or hangs: the response is unaffected (Task 2 test).
- Org A asks for org B's `request_id` on the trace endpoint: 404, no data (Task 5 test).

---

## File Structure

- Create `backend/app/tracing.py`: `TraceState`, contextvar helpers, id validation.
- Create `backend/app/services/request_log.py`: `record_request(state)` (insert, never raises).
- Replace `backend/app/middleware/logging.py` content with the ASGI `TracingMiddleware` (keep the module path so imports stay stable; delete the old class).
- Modify `backend/app/main.py`: register `TracingMiddleware` last (outermost).
- Modify `backend/app/auth/api_key.py`, `backend/app/auth/dependencies.py`: populate actor.
- Modify `backend/app/services/audit.py`: default `request_id`.
- Modify `backend/app/queue.py`, `backend/app/queue_consumer.py`, `backend/app/jobs/dispatch.py`: propagate id.
- Create `backend/app/routes/sdk/trace.py`; register in `backend/app/routes/sdk/__init__.py`.
- Create `supabase/migrations/20261130100000_api_request_log.sql`.
- Tests: `backend/tests/test_tracing.py`, `test_trace_route.py`, extend `test_audit.py`, `test_queue_jobs.py`.
- Modify docs: `docs/architecture.md`, `docs/operations.md` (logging and troubleshooting).

---

### Task 1: Trace state and request-id validation

**Files:**
- Create: `backend/app/tracing.py`
- Test: `backend/tests/test_tracing.py`

**Interfaces:**
- Produces:
  - `@dataclass class TraceState`: `request_id: str`, `method: str = ""`, `route: str = ""`, `status: int | None = None`, `latency_ms: int | None = None`, `org_id: str | None = None`, `api_key_id: str | None = None`, `key_prefix: str | None = None`, `actor_type: str | None = None` (`user | api_key | None`), `actor_id: str | None = None`, `error_code: str | None = None`.
  - `normalize_request_id(raw: str | None) -> str` (valid input returned unchanged, anything else a new UUID4 string).
  - `start_trace(request_id: str) -> TraceState` (sets the contextvar), `current_trace() -> TraceState | None`, `current_request_id() -> str | None`, `set_actor(*, org_id, actor_type, actor_id, api_key_id=None, key_prefix=None) -> None` (no-op when no trace is active).

- [ ] **Step 1: Write failing tests** in `test_tracing.py`: `test_normalize_keeps_valid_id` (`"abc-123_X"` returned as is); `test_normalize_rejects_newline`, `..._too_long` (65 chars), `..._empty`, `..._none` each return a value matching UUID4 format and differing from input; `test_set_actor_without_trace_is_noop` (no exception); `test_set_actor_updates_current_trace` (after `start_trace("r1")`, `set_actor(org_id="o", actor_type="api_key", actor_id="k", api_key_id="k", key_prefix="lx_abcdef012345_")`, `current_trace().org_id == "o"`).
- [ ] **Step 2:** Run `cd backend && pytest tests/test_tracing.py -v`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement `app/tracing.py` as specified (a `ContextVar[TraceState | None]`).
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(tracing): trace state and request-id validation`.

---

### Task 2: Migration, persistence service, ASGI middleware

**Files:**
- Create: `supabase/migrations/20261130100000_api_request_log.sql`
- Create: `backend/app/services/request_log.py`
- Rewrite: `backend/app/middleware/logging.py` (class `TracingMiddleware`)
- Modify: `backend/app/main.py:38-39`
- Test: `backend/tests/test_tracing.py` (middleware tests); update `backend/tests/test_middleware.py` imports of `RequestLoggingMiddleware` to `TracingMiddleware` and adjust its assertions to the new JSON fields.

**Interfaces:**
- Consumes: Task 1 `TraceState`, `normalize_request_id`, `start_trace`.
- Produces:
  - SQL: `private.api_request_log(id uuid pk default gen_random_uuid(), request_id text not null, org_id uuid null, api_key_id uuid null, key_prefix text null, actor_type text null, actor_id text null, method text not null, route text not null, status smallint not null, latency_ms integer not null, error_code text null, created_at timestamptz not null default now())`; indexes `(org_id, created_at desc)` and `(request_id)`; RLS enabled, no policies; function `private.purge_api_request_log()` deleting rows older than 30 days; `cron.schedule('lexio-request-log-purge', '30 3 * * *', ...)` following the pattern in `20261128230000_retention_purge.sql`.
  - `record_request(state: TraceState) -> None` in `app/services/request_log.py`: inserts via `_service_client().schema("private").from_("api_request_log")`; runs the blocking call with `anyio.to_thread.run_sync` under `anyio.fail_after(2)`; swallows and `logger.exception`s everything.
  - `class TracingMiddleware` (pure ASGI, `__init__(self, app)`, `async __call__(scope, receive, send)`), handling only `scope["type"] == "http"`.

Behaviour of `TracingMiddleware`: read `x-request-id` header, `normalize_request_id`, `start_trace`; wrap `send` to add `X-Request-ID` to `http.response.start` and capture status; on exception from the app, set status 500, re-raise after recording; after the response completes, set `route` from `scope.get("route").path` if present else the literal `"unmatched"` (never the raw path for unmatched, to keep cardinality low), `method`, `latency_ms`, print one JSON line (`request_id, method, route, status, duration_ms, org_id, actor_type, actor_id, key_prefix, error_code`) to stdout, then `await record_request(state)`. Skip recording for `GET /health`.

- [ ] **Step 1: Write failing tests** using a small FastAPI app wrapped in `TracingMiddleware`, with `app.services.request_log.record_request` patched via `mocker`:
  - `test_generates_request_id_header` (response header is a UUID, `record_request` called once with the same id and `status == 200`, `route == "/ping"`).
  - `test_echoes_valid_client_request_id` (`X-Request-ID: ci-run-42`).
  - `test_rejects_malicious_request_id` (header `"a b"`, and a 500-char value): response header is a fresh UUID.
  - `test_unhandled_exception_returns_500_with_header_and_records_500` (route raises `RuntimeError`; use `TestClient(app, raise_server_exceptions=False)`).
  - `test_record_failure_does_not_affect_response` (`record_request` side effect raises; 200 still returned). Also `test_record_request_swallows_db_errors` calling the real function with `_service_client` patched to raise.
  - `test_health_not_recorded`; `test_log_line_has_no_query_or_auth` (capture stdout with `capsys`; request `/ping?secret=1` with `Authorization: Bearer topsecret`; assert neither string appears).
  - `test_rate_limited_response_is_recorded`: full `app.main.app` with a patched redis that forces 429; asserts `record_request` saw status 429 (proves middleware order).
- [ ] **Step 2:** Run `pytest tests/test_tracing.py -v`. Expected: FAIL.
- [ ] **Step 3:** Write the migration, `request_log.py`, and the middleware. In `main.py` register `TracingMiddleware` after `RateLimitMiddleware` so it is outermost; remove the `RequestLoggingMiddleware` import.
- [ ] **Step 4:** Run `pytest tests/test_tracing.py tests/test_middleware.py -v`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(tracing): ASGI tracing middleware and api_request_log table`.

---

### Task 3: Populate the actor from auth

**Files:**
- Modify: `backend/app/auth/api_key.py` (`resolve_api_key`), `backend/app/auth/dependencies.py` (`get_user_context`, `get_any_context` JWT branch)
- Test: `backend/tests/test_auth.py` (add cases)

**Interfaces:**
- Consumes: `tracing.set_actor`.
- Produces: after successful API-key resolution, trace has `org_id`, `actor_type="api_key"`, `actor_id=api_key_id`, `api_key_id`, `key_prefix`. After a failed resolution (any `HTTPException(401)` path), trace has only `key_prefix` and `error_code="invalid_api_key"`. After JWT verification: `actor_type="user"`, `actor_id=user_id`, `org_id`. A new helper `tracing.set_error_code(code: str) -> None`.

- [ ] **Step 1: Write failing tests**: `test_resolve_api_key_sets_trace_actor` (start a trace, resolve a mocked valid key, assert fields); `test_resolve_api_key_failure_records_prefix_only` (bad hash; `org_id is None`, `key_prefix` set, `error_code == "invalid_api_key"`); `test_jwt_context_sets_trace_actor`.
- [ ] **Step 2:** Run `pytest tests/test_auth.py -v`. Expected: new tests FAIL.
- [ ] **Step 3:** Call `set_actor` / `set_error_code` at the specified points; prefix is `raw_key[:16]` (the full raw key is never stored).
- [ ] **Step 4:** Run `pytest tests/test_auth.py tests/test_tracing.py -v`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(tracing): record actor and key prefix from auth`.

---

### Task 4: Propagate the id to audit events and queue jobs

**Files:**
- Modify: `backend/app/services/audit.py:41-77`, `backend/app/queue.py` (`_enqueue_vercel`), `backend/app/queue_consumer.py` (`handle_job`), `backend/app/jobs/dispatch.py` (`run_job`)
- Test: `backend/tests/test_audit.py`, `backend/tests/test_queue_jobs.py`

**Interfaces:**
- Consumes: `current_request_id`, `start_trace`, `record_request`.
- Produces:
  - `record_audit_event(..., request_id=None)`: when `request_id` is None, uses `current_request_id()`.
  - Vercel queue message becomes `{"job": name, "payload": payload, "request_id": current_request_id()}`; the consumer reads `body.get("request_id")` (absent on old in-flight messages), and calls `run_job(name, payload, delivery=..., request_id=...)`.
  - `run_job(name, payload=None, delivery=None, request_id: str | None = None)`: when `request_id` is given, `start_trace(request_id)` before the job and, after the job finishes or fails, records one `api_request_log` row with `method="JOB"`, `route=f"job:{name}"`, `status=200` on success or `500` on exception (re-raise), `latency_ms`. Job payloads and the job signature binding are unchanged (the id is not part of the payload).
  - The `arq` backend is legacy and is not propagated (note in docs).

- [ ] **Step 1: Write failing tests**: `test_audit_defaults_request_id_from_trace` (start trace `"r9"`, call `record_audit_event` with the service client patched, inserted row has `request_id == "r9"`); `test_audit_explicit_request_id_wins`; `test_enqueue_vercel_includes_request_id` (patch `vercel.queue.send`, assert envelope); `test_run_job_records_job_row` (patch `record_request`; success → `route == "job:send_notification"`, status 200; failing job → status 500 and exception re-raised); `test_run_job_without_request_id_unchanged`.
- [ ] **Step 2:** Run `pytest tests/test_audit.py tests/test_queue_jobs.py -v`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement as specified; keep `InvalidPayload`/`UnknownJob` behaviour.
- [ ] **Step 4:** Run `pytest tests/test_audit.py tests/test_queue_jobs.py tests/test_run_comparison_job.py -v`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(tracing): propagate request_id to audit events and queue jobs`.

---

### Task 5: Trace endpoint

**Files:**
- Create: `backend/app/routes/sdk/trace.py`; Modify: `backend/app/routes/sdk/__init__.py` (include router)
- Test: `backend/tests/test_trace_route.py`

**Interfaces:**
- Consumes: `get_any_context`, `_service_client`.
- Produces: `GET /sdk/trace/{request_id}` returning `{"request_id", "requests": [...], "audit_events": [...]}`. `requests` are `api_request_log` rows (including `JOB` rows) and `audit_events` rows (`select("id, action, entity_type, entity_id, actor_type, actor_id, created_at")`, never `before`/`after`), both filtered by `org_id == ctx.org_id`. Returns 404 when both are empty. `request_id` path param validated with the Task 1 regex, otherwise 404. Requires JWT role member+ or an API key with `read` scope (a key with no `read` scope gets 403).

- [ ] **Step 1: Write failing tests**: `test_trace_returns_rows_for_own_org`; `test_trace_cross_org_returns_404` (rows exist only for another org); `test_trace_excludes_before_after_payloads`; `test_trace_invalid_id_404`; `test_trace_key_without_read_scope_403`; `test_trace_requires_auth_401`.
- [ ] **Step 2:** Run `pytest tests/test_trace_route.py -v`. Expected: FAIL.
- [ ] **Step 3:** Implement the route following the style of `routes/sdk/analytics.py`.
- [ ] **Step 4:** Run `pytest tests/test_trace_route.py -v`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(tracing): GET /sdk/trace/{request_id}`.

---

### Task 6: Docs and full verification

**Files:**
- Modify: `docs/architecture.md` (new "Tracing and request log" section, table list), `docs/operations.md` (troubleshooting: find a request by id; retention), `docs/known-limitations.md` (arq backend does not propagate ids), `CLAUDE.md` (Key tables list gains `api_request_log`).

- [ ] **Step 1:** Update the docs. State the 30-day retention, the id format, that unauthenticated requests are stored with null org and key prefix only, and the trace endpoint.
- [ ] **Step 2:** Run `cd backend && pytest -q`. Expected: all tests pass (previous 147 plus the new ones), coverage not lower than before.
- [ ] **Step 3:** Run a local smoke check: `uvicorn app.main:app` then `curl -i -H 'X-Request-ID: smoke-1' localhost:8000/health` shows `x-request-id: smoke-1`; `curl -i -H 'X-Request-ID: bad id' localhost:8000/sdk/prompts` shows a UUID and a 401.
- [ ] **Step 4:** Commit `docs: tracing and request log`; push; open the PR (no `--reviewer`; Codex reviews automatically).
