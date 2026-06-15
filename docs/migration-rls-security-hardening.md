# Migration: RLS Security Hardening & Python App Readiness

**Migration ID prefix:** `20260616`
**Status:** Planned
**Author:** Sibi Kenthottil
**Last updated:** 2026-06-15

---

## 1. Purpose

This migration establishes database-layer security enforcement as a prerequisite for migrating the Lexio backend from Supabase Edge Functions to a Python FastAPI application. It also bundles several pending schema and security items that are logically inseparable from this work.

The core problem being solved: all 30 Edge Functions currently use the Supabase service role key, which bypasses Row Level Security entirely. Org-scoping is enforced purely in application code. A single bug — a wrong variable, a missing filter — leaks cross-organisation data with no database-level safety net. Moving to a Python app hosted on external infrastructure makes this risk significantly larger because the service role key would live in an environment variable on a server outside Supabase's network boundary.

---

## 2. Bundled Pending Items

The following items from `pending_changes.md` and `implementation-gap.md` are resolved in this migration because they are schema changes that would otherwise require a separate migration touching the same tables, or they are directly required for the security model being established here.

| Item | Source | Why bundled |
|---|---|---|
| `api_key_id NOT NULL` constraint blocks session-token flows | pending_changes §8 | Affects `private.token_usage`; the RLS policy on that table must account for nullable `api_key_id` at the same time the column is fixed |
| Immutable audit log (`private.audit_log`) | pending_changes C-1 | Cannot enforce audit trails without first establishing who can write to which tables; RLS and audit log are designed together |
| Service role usage controls documentation | pending_changes C-2 | The documented control is this migration itself — inseparable |
| Auth middleware coverage CI lint | pending_changes C-7 | The CI check enforces the new security model established here; released together |
| `last_used_at` column on `api_keys` | pending_changes C-9 | Simple column addition on `private.api_keys`; the RLS policy on that table is being written in this migration anyway |
| Realtime authorisation wiring verification | implementation-gap §4.1 | `validate_comparison_access` is a SECURITY DEFINER function; its correctness must be verified as part of the RLS work since Realtime bypasses row-level checks without it |

Items explicitly excluded from this migration: bug fixes (§1–4), SDK contract drift (§5), billing timestamp mismatch (§7), multi-prompt test matrices (§9), and all SOC 2 operational/process items (C-3, C-4, C-5, C-6, C-8). Those remain in their own tracks.

---

## 3. Background: Current Security Model

### 3.1 How the private schema is protected today

The `private` schema contains all application data. It has no RLS policies. Access is controlled by two mechanisms:

**Application-layer scoping via service role:** Every Edge Function calls `serviceClient()`, which authenticates with the service role key. This key bypasses all Postgres access controls. The function then manually appends `.eq("organisation_id", orgId)` to every query, where `orgId` is extracted from the user's JWT by application code before the database call.

**SECURITY DEFINER views in the `api` schema:** Read-heavy operations for dashboard and SDK use are served through views in the `api` schema. These views are defined as `SECURITY DEFINER`, meaning they execute as the role that owns them (typically `postgres`), not the calling user. The view definitions contain a WHERE clause that extracts `organisation_id` from `auth.jwt() -> 'app_metadata' ->> 'organisation_id'`, ensuring users see only their own organisation's rows. These views are safe because the scoping logic is in the database, not in application code.

**Vault helper functions:** BYOK provider key operations (`byok_store_secret`, `byok_update_secret`, `byok_get_secret`, `byok_delete_secret`) are SECURITY DEFINER functions granted only to `service_role`. Even a compromised `authenticated` session cannot call them directly.

### 3.2 Why this breaks when moving to Python

In the Edge Function model, the service role key never leaves Supabase infrastructure. It is injected as an environment variable into Deno functions that run inside Supabase's own network. There is no persistent server holding the key.

In a Python FastAPI application, the service role key would be stored in an environment variable on an external server (Oracle VM, Fly.io, Hetzner, etc.). This changes the threat model significantly:

- The key can be extracted from the server if the server is compromised
- The key is present in CI/CD pipelines and deployment secrets
- A bug in any route handler that omits an `organisation_id` filter would silently return cross-tenant data with no database-level catch

### 3.3 What the fix achieves

After this migration:

- **RLS is enabled on all `private.*` tables.** An unscoped query from the `authenticated` role returns zero rows, not all rows. Application bugs fail safely.
- **User-authenticated writes go through SECURITY DEFINER Postgres functions.** The Python app calls these functions with the user's JWT; the database extracts `organisation_id` from the token internally. The Python app never touches `organisation_id` for user-scoped writes.
- **Service role in the Python app is restricted to three legitimate use cases:** API key hash lookup, Vault operations, and background async tasks. Background tasks use a dedicated `lexio_worker` Postgres role, not the full service role.
- **An immutable audit log captures all sensitive writes**, satisfying SOC 2 requirement C-1.

---

## 4. Migration Files

This work is split across four migration files to allow independent rollback and easier review.

### Migration A — Schema additions (runs first, no breaking changes)

Adds new columns and tables that nothing depends on yet. Safe to run while the system is live.

**Changes:**

- Add `last_used_at TIMESTAMPTZ` (nullable) to `private.api_keys`. Updated by `resolveApiKeyContext` on every SDK call.
- Add `api_key_id` nullable constraint fix on `private.token_usage`. Currently `NOT NULL`, which causes inserts to fail when a request is authenticated via session token rather than an API key. Change to nullable; the column already has a foreign key to `private.api_keys` which is sufficient for lookups. Rows authenticated via session token will have `api_key_id = NULL` and `user_id` populated instead.
- Create `private.audit_log`. Structure described in section 5. Insert-only; `UPDATE` and `DELETE` are blocked by a `BEFORE` trigger that raises an exception. No grants to `authenticated` role.

### Migration B — Postgres roles and SECURITY DEFINER write functions

Creates the `lexio_worker` database role and all SECURITY DEFINER functions that replace service-role writes for user-authenticated operations.

**New role:**

`lexio_worker` is a login role used by the Python app for background task operations (comparison runner, eval scoring, billing reconciliation, webhook delivery). It has narrowly scoped table-level permissions: `SELECT` and `INSERT` on `comparison_results`, `eval_token_usage`, `token_usage`, `webhooks`; `SELECT` and `UPDATE` on `comparisons` and `test_runs`. It does not have access to `organisations`, `users`, `api_keys`, `prompt_versions`, or any billing tables.

**SECURITY DEFINER functions in the `api` schema** (all grant EXECUTE to `authenticated` only, revoked from `PUBLIC`):

These functions run as `postgres` internally but are called with the user's JWT. Each function extracts `organisation_id` from `auth.jwt()` as the first operation and raises an exception if it is missing or null. The Python app passes no `organisation_id` parameter — the database owns that resolution.

Functions created (one per write operation category):

- Prompt management: create prompt, update prompt, soft-delete prompt, restore prompt
- Version management: create prompt version, promote version to stable, update version metadata
- Team management: invite member, update member role, remove member
- API key management: create API key, revoke API key
- Provider key management: register provider key (calls Vault RPC internally), revoke provider key
- Feedback: record feedback event
- Comparison submission: validate and enqueue comparison (replaces the write portion of `submit-comparison`)
- Test run submission: validate and enqueue test run (replaces the write portion of `run-tests`)
- Suggestion management: apply suggestion to prompt version

Each function appends a corresponding row to `private.audit_log` before returning. The audit write is part of the same transaction as the primary write — if the audit fails, the primary write is rolled back.

### Migration C — RLS policies

Enables RLS on all `private.*` tables and creates the two-policy pattern for each.

**Policy pattern per table:**

Every table gets exactly two policies:

1. A `service_role` bypass policy (`TO service_role USING (true) WITH CHECK (true)`) — allows the service role to perform any operation. This preserves existing Edge Function behaviour and allows `lexio_worker` operations that run under the service role connection in QStash-style contexts.

2. An `authenticated` isolation policy (`TO authenticated USING (organisation_id = (...jwt claim...))`) — scopes all reads and writes to the calling user's organisation. The `organisation_id` is extracted from `app_metadata` in the JWT, not from a query parameter.

**Tables receiving RLS:**

All tables in `private` schema: `organisations`, `users`, `organisation_members`, `api_keys`, `prompts`, `prompt_versions`, `comparisons`, `comparison_results`, `test_runs`, `token_usage`, `eval_token_usage`, `model_configurations`, `webhooks`, `billing_hourly_ledger`, `prompt_suggestions`, `feedback_events`, `audit_log`, `safety_events`.

`audit_log` receives only the service_role bypass policy — no `authenticated` read policy. Reads are served through a separate `api.my_audit_log` SECURITY DEFINER view that restricts columns and scopes to the user's organisation.

**Tables not receiving RLS (no `organisation_id`, system-level):**

`rate_limit_configs`, `plan_defaults`. These are read-only reference tables; no user can write to them via the API.

### Migration D — Realtime authorisation verification and api schema additions

Verifies and corrects the Realtime authorisation hook for `private.comparison_results`. Also adds the `api.my_audit_log` view.

**Realtime fix:**

The `validate_comparison_access` function is called by Supabase Realtime when a client subscribes to changes on `private.comparison_results`. Without this function returning the correct boolean, Realtime would bypass RLS and broadcast comparison result changes to any authenticated subscriber regardless of organisation. This migration verifies the function exists, tests that it correctly returns `false` for cross-organisation access attempts, and adds it as a `BEFORE SUBSCRIBE` hook if not already wired.

**New view:**

`api.my_audit_log` exposes `recorded_at`, `actor_email` (joined from `private.users`), `action`, `table_name`, `record_id`, and `new_values` for the calling user's organisation. It does not expose `old_values` (to prevent credential leakage if old BYOK key values were somehow logged) or `actor_user_id` directly. Accessible to `authenticated` role; owner and admin roles only enforced at the application layer.

---

## 5. Audit Log Design

The `private.audit_log` table is the SOC 2 C-1 requirement. Its design is insert-only and tamper-evident.

**Columns:**

- `id`: bigserial primary key
- `recorded_at`: timestamptz, default now(), not null — indexed with `organisation_id` for dashboard queries
- `organisation_id`: uuid FK to `private.organisations` — nullable for system-level events with no org context
- `actor_user_id`: uuid — null when the action was performed via API key with no session
- `actor_key_id`: uuid — null when the action was performed via session token
- `action`: text not null — namespaced action string in `entity.verb` format (e.g. `prompt.created`, `api_key.revoked`, `user.role_changed`, `byok_key.registered`)
- `table_name`: text not null — the `private.*` table that was modified
- `record_id`: text not null — the primary key of the affected row, always cast to text
- `old_values`: jsonb — snapshot of changed columns before the write; null for inserts
- `new_values`: jsonb — snapshot of changed columns after the write; null for deletes

**Tamper prevention:**

A `BEFORE UPDATE OR DELETE ON private.audit_log FOR EACH ROW` trigger raises `EXCEPTION 'audit_log is immutable'`. This means even the service role cannot alter or delete audit rows through normal Postgres operations. Physical deletion requires a superuser operating outside PostgREST.

**Sensitive column exclusion:**

The SECURITY DEFINER write functions that log to `audit_log` explicitly exclude sensitive columns from `old_values` and `new_values`. Specifically: `key_hash`, `byok_vault_secret_id`, `encrypted_*` columns, `signing_secret`, `auth_header_value`. These are replaced with `[redacted]` in the jsonb payload before insertion.

**Required audit coverage (minimum):**

- `api_key.created`, `api_key.revoked` — logged by provider key management functions
- `byok_key.registered`, `byok_key.revoked` — logged by provider key management functions
- `user.role_changed` — logged by team management functions
- `user.removed` — logged by team management functions
- `prompt.deleted`, `prompt.restored` — logged by prompt management functions
- `prompt_version.promoted` — logged by version management functions
- `org.plan_changed` — logged by the Stripe webhook handler (in Python app)

---

## 6. Python App Interaction Model

After this migration the Python app uses three distinct authentication modes, never mixing them:

**Mode 1 — User JWT (dashboard and user-facing API routes)**

The Python app forwards the user's JWT to the Supabase client. All reads use `api.*` SECURITY DEFINER views. All writes call `api.*` SECURITY DEFINER functions via `supabase.rpc()`. The service role key is never used in this mode. The Python app does not handle `organisation_id` for writes — it is always resolved inside the database from the JWT.

**Mode 2 — API key (SDK routes)**

The Python app receives an SDK API key, hashes it with SHA-256, and looks it up in `private.api_keys` using the service role client. This is the one legitimate use of service role in the user-facing request path: the lookup requires access to `key_hash` which is not exposed in any `api.*` view. After resolving `org_id` and `api_key_id` from this lookup, subsequent reads use `api.*` views called with a constructed JWT context, not further service role queries.

**Mode 3 — Background tasks (lexio_worker)**

The Python async job worker connects to Postgres as `lexio_worker`. This role has no access to `api.*` views or SECURITY DEFINER functions. It writes directly to the narrow set of tables it owns (`comparison_results`, `eval_token_usage`, etc.) using explicit `organisation_id` values that were resolved at job enqueue time (when a user JWT was still present) and stored in the job payload. The `lexio_worker` role cannot read from or write to `organisations`, `api_keys`, `users`, or `prompt_versions`.

---

## 7. Deployment Order

Steps must be executed in this exact order. The migration is designed to be zero-downtime for existing Edge Functions because RLS with a service_role bypass policy does not change the behaviour of any existing service role query.

1. Deploy **Migration A** (schema additions). Verify `last_used_at` column exists, `api_key_id` is nullable, `audit_log` table exists with tamper trigger.
2. Deploy **Migration B** (roles and SECURITY DEFINER functions). Verify all `api.*` write functions exist and are callable by a test authenticated session. Verify `lexio_worker` role exists with correct grants.
3. Deploy **Migration C** (RLS policies). This is the point of no return for the security model change. After this step, any unauthenticated or misconfigured query to `private.*` tables from the `authenticated` role returns zero rows. Verify all existing Edge Functions still work correctly — they use service role which bypasses RLS.
4. Deploy **Migration D** (Realtime and `api.my_audit_log`). Verify Realtime authorisation hook is in place. Verify `api.my_audit_log` view returns rows for the test organisation.
5. Run the CI auth coverage lint check against the full Edge Function codebase to confirm no function is missing `resolveAuthContext` before any database call.
6. Update Python app to use Mode 1 / Mode 2 / Mode 3 connection patterns as described in section 6.
7. Remove service role usage from all Python routes that handle user-authenticated requests.

---

## 8. Rollback Plan

**Migration A:** Safe to roll back at any time. Dropping `last_used_at` and reverting `api_key_id` nullability is non-destructive as long as no session-token rows have been inserted yet. Dropping `audit_log` is safe before any production audit rows exist.

**Migration B:** Roll back by dropping `api.*` write functions and `lexio_worker` role. No data loss.

**Migration C:** This is the critical rollback point. Disabling RLS (`ALTER TABLE ... DISABLE ROW LEVEL SECURITY`) restores the previous behaviour immediately. No data is affected. If RLS causes unexpected empty result sets in existing Edge Functions (which should not happen given the service_role bypass policy), this is the fast rollback.

**Migration D:** Roll back by removing the Realtime hook and dropping `api.my_audit_log`. No data loss.

---

## 9. Verification Checklist

To be completed before marking the migration as production-ready:

**Schema verification**
- `private.api_keys` has `last_used_at` column, nullable timestamptz
- `private.token_usage.api_key_id` is nullable
- `private.audit_log` exists with tamper trigger; `UPDATE` and `DELETE` raise exception
- All `private.*` tables have RLS enabled (`pg_tables.rowsecurity = true`)
- `lexio_worker` role exists with exactly the documented grants — no more, no less

**Functional verification**
- An `authenticated` session with org A cannot read rows belonging to org B through any `private.*` table direct query
- An `authenticated` session can successfully call all `api.*` write functions and the correct `organisation_id` is stored
- Service role queries are unaffected by RLS (existing Edge Function smoke tests pass without changes)
- `validate_comparison_access` returns `false` when called with a comparison belonging to a different organisation
- `api.my_audit_log` returns audit rows scoped to the calling user's organisation only

**Security verification**
- `byok_store_secret`, `byok_update_secret`, `byok_get_secret`, `byok_delete_secret` are not callable from `authenticated` role
- `private.audit_log` rows cannot be updated or deleted by service role via PostgREST
- CI auth coverage lint passes against all 30 Edge Functions

---

## 10. Open Questions

- **`lexio_worker` password management:** The `lexio_worker` role requires a password stored in the Python app's environment. Decide whether this is a Supabase secret, a Vault-managed credential, or a connection string injected at deploy time.
- **JWT claim availability in background tasks:** Mode 3 background tasks pass `organisation_id` in the job payload. Confirm the job payload is validated and not injectable at the point of enqueue (i.e. `organisation_id` comes from the resolved auth context at enqueue time, never from user-supplied input).
- **Audit log retention policy:** SOC 2 typically requires audit logs retained for one year. Confirm whether `cleanup-retention` should exclude `audit_log` explicitly (it should — retention cleanup must not touch the audit log).
- **`api.my_audit_log` access level:** Currently proposed as owner and admin only enforced at application layer. Consider enforcing this at the database level via a second RLS-style policy on the view or a role check inside the SECURITY DEFINER function.
