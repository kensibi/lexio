# Lexio Shared Middleware Specification

> **Status:** v1.0 — Required before any Edge Function ships to production.
> All Edge Functions (except `on-user-signup` and `handle-stripe-webhook`, which have their own signature-verified entry paths) MUST call this middleware as their **first** operation, before any business logic.

---

## 1. Purpose

Every user-facing Edge Function runs with the Supabase **service role key**, which bypasses all Row-Level Security (RLS). The middleware is the **only** enforcement layer preventing one organisation from accessing another's data. A single omitted `org_id` check in an Edge Function is a complete multi-tenant privilege escalation.

This spec defines:
1. The canonical implementation of `_shared/auth.ts`
2. The exact checks and their order
3. Required unit test coverage
4. Fail-closed semantics

---

## 2. Middleware Contract

### 2.1 Function Signature

```typescript
// supabase/functions/_shared/auth.ts

export interface AuthContext {
  userId: string;         // UUID from JWT sub claim
  orgId: string;          // UUID from JWT app_metadata.organisation_id
  role: 'owner' | 'admin' | 'member' | 'viewer';
  apiKeyId: string | null; // Non-null when request is SDK/programmatic
  scopes: string[];        // ['read'] | ['read','write'] | ['read','write','admin']
}

/**
 * Extracts and validates the caller's identity from either a session JWT or
 * an API key header. FAILS CLOSED — throws on any ambiguity.
 *
 * @throws {AuthError} with HTTP status and machine-readable code on any failure.
 */
export async function resolveAuthContext(req: Request): Promise<AuthContext>
```

### 2.2 Resolution Logic (ordered — first match wins)

```
1. If header `Authorization: Bearer <token>` present:
     → Verify JWT signature using SUPABASE_JWT_SECRET (HS256)
     → Extract sub (user UUID) and app_metadata.organisation_id
     → If either claim is missing → FAIL CLOSED (401, code: MISSING_ORG_CLAIM)
     → Query private.users WHERE supabase_auth_id = sub AND organisation_id = org_id
       AND deleted_at IS NULL
     → If no row → FAIL CLOSED (403, code: USER_NOT_IN_ORG)
     → Return AuthContext { userId, orgId, role, apiKeyId: null, scopes: [...roleScopes] }

2. If header `x-api-key: <key>` present:
     → Hash key with SHA-256 (constant-time HMAC comparison)
     → Query private.api_keys WHERE key_hash = hash AND revoked_at IS NULL
       AND (expires_at IS NULL OR expires_at > now())
     → If no row → FAIL CLOSED (401, code: INVALID_API_KEY)
     → Return AuthContext { userId: null, orgId: key.organisation_id,
                            role: 'member', apiKeyId: key.id, scopes: key.scopes }

3. No recognized credential → FAIL CLOSED (401, code: NO_CREDENTIAL)
```

> **CRITICAL:** Step 1 must use **constant-time string comparison** (via `crypto.subtle.timingSafeEqual`) when checking the API key hash. Standard `===` is vulnerable to timing attacks.

---

## 3. Org Isolation Guard

After `resolveAuthContext`, every Edge Function MUST call `assertOrgAccess` before reading or writing any resource:

```typescript
/**
 * Asserts that the resolved caller has access to the target organisation.
 * Must be called before ANY database read or write involving a resource ID.
 *
 * Usage:
 *   const ctx = await resolveAuthContext(req);
 *   await assertOrgAccess(ctx, targetOrgId);
 *   // only now is it safe to query private schema
 */
export function assertOrgAccess(ctx: AuthContext, targetOrgId: string): void {
  if (ctx.orgId !== targetOrgId) {
    // Log anomaly BEFORE throwing — never silently swallow
    console.error('[SECURITY] Org mismatch', {
      callerOrg: ctx.orgId,
      targetOrg: targetOrgId,
      userId: ctx.userId,
      apiKeyId: ctx.apiKeyId,
    });
    throw new AuthError(403, 'ORG_ACCESS_DENIED');
  }
}
```

> **Anomaly detection:** The `console.error` above is forwarded to Supabase logs. A Logflare alert rule SHOULD be created on the `[SECURITY] Org mismatch` string to page on-call if more than 3 events occur per minute.

---

## 4. Scope Guard

```typescript
/**
 * Asserts the caller has the required scope for a write or admin operation.
 * Called after assertOrgAccess.
 */
export function assertScope(ctx: AuthContext, required: 'read' | 'write' | 'admin'): void {
  const hierarchy = { read: 0, write: 1, admin: 2 };
  const maxCallerScope = Math.max(...ctx.scopes.map(s => hierarchy[s] ?? -1));
  if (maxCallerScope < hierarchy[required]) {
    throw new AuthError(403, 'INSUFFICIENT_SCOPE');
  }
}
```

---

## 5. AuthError Class

```typescript
export class AuthError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: string,
    message?: string
  ) {
    super(message ?? code);
  }

  toResponse(): Response {
    return new Response(
      JSON.stringify({ type: 'about:blank', title: this.code, status: this.httpStatus }),
      { status: this.httpStatus, headers: { 'Content-Type': 'application/problem+json' } }
    );
  }
}
```

---

## 6. Canonical Edge Function Wrapper

Every Edge Function MUST follow this exact pattern. No exceptions:

```typescript
// supabase/functions/my-function/index.ts
import { resolveAuthContext, assertOrgAccess, assertScope, AuthError } from '../_shared/auth.ts';

Deno.serve(async (req) => {
  try {
    const ctx = await resolveAuthContext(req);
    const body = await req.json();

    // For any resource-targeted operation:
    await assertOrgAccess(ctx, body.organisation_id);
    assertScope(ctx, 'write'); // or 'read' / 'admin'

    // ... business logic ...

    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  } catch (e) {
    if (e instanceof AuthError) return e.toResponse();
    console.error('[ERROR]', e);
    return new Response(JSON.stringify({ type: 'about:blank', title: 'INTERNAL_ERROR', status: 500 }), { status: 500 });
  }
});
```

---

## 7. Required Unit Test Coverage

Location: `supabase/functions/_shared/auth.test.ts` (Deno test runner)

| # | Test case | Expected behaviour |
|---|---|---|
| 1 | Valid JWT, matching org in DB | Returns `AuthContext` with correct `role` and `orgId` |
| 2 | Valid JWT, `organisation_id` claim missing from `app_metadata` | Throws `AuthError(401, MISSING_ORG_CLAIM)` |
| 3 | Valid JWT, user not in claimed org (deleted/moved) | Throws `AuthError(403, USER_NOT_IN_ORG)` |
| 4 | Valid API key, active | Returns `AuthContext` with correct `scopes` and `apiKeyId` |
| 5 | Valid API key, revoked | Throws `AuthError(401, INVALID_API_KEY)` |
| 6 | Valid API key, expired | Throws `AuthError(401, INVALID_API_KEY)` |
| 7 | No credential present | Throws `AuthError(401, NO_CREDENTIAL)` |
| 8 | `assertOrgAccess` — matching org | No throw |
| 9 | `assertOrgAccess` — mismatched org | Throws `AuthError(403, ORG_ACCESS_DENIED)` + logs `[SECURITY]` prefix |
| 10 | `assertScope` — caller has `write`, requires `read` | No throw |
| 11 | `assertScope` — caller has `read`, requires `write` | Throws `AuthError(403, INSUFFICIENT_SCOPE)` |
| 12 | Timing-safe comparison — correct key | Passes, no timing observable difference |

> These tests MUST run in the `edge-function-checks` CI job and block merge to `main` on failure.

---

## 8. Exempted Functions and Their Alternative Guards

| Edge Function | Exemption reason | Alternative guard |
|---|---|---|
| `on-user-signup` | Implemented as a Supabase Auth Hook running inside the auth transaction — no HTTP request surface, no JWT present | Executes under service role key directly; Supabase Auth runtime handles invocation security |
| `handle-stripe-webhook` | Called by Stripe, no Lexio credential | Validates `Stripe-Signature` header using `stripe.webhooks.constructEvent()` |
| `run-comparison` | Internal QStash callback | Validates `Upstash-Signature` HMAC header; no org claim in JWT |
| `deliver-webhook` | Internal QStash callback | Same as `run-comparison` |
| `check-quotas` | Scheduled QStash cron | Same as `run-comparison` |
