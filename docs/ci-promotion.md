# Promoting prompts from CI/CD

Make a prompt version live (and roll it back) with one authenticated call, so a pipeline can promote automatically once its checks pass. Everything is audited and traceable, and a retried or racing job cannot promote twice or promote over someone else's change.

## 1. Create a key that can promote

Settings → API Keys → Generate. Tick **promote**.

- `promote` is its own scope. `write` and `admin` do **not** imply it, so an existing key keeps doing exactly what it did.
- A CI key usually needs only `read` + `promote`. Tick *Restrict to specific prompts* to limit it to the prompts that pipeline owns. Such a key can read and promote only those prompts; any other prompt in your organisation answers `404`, the same as a prompt that does not exist.
- A restricted key is refused (`403`) on everything that exposes organisation-wide data: prompt versions, comparisons and their outputs, test runs, analytics and traces. It can still fetch its own prompts, promote, roll back, read their history and check the quota.
- A restriction is only offered for keys that have `promote` and **no** `write` or `admin` scope.
- Keys belong to one organisation. A key can never see or change another organisation's prompts.

Store the key as a CI secret (for example `LEXIO_PROMOTE_KEY`). Users can promote from the dashboard too, but only with the admin or owner role.

## 2. The endpoints

`{prompt}` is the prompt's slug or id. Auth: `x-api-key: lx_live_...`.

| Method | Path | What it does |
|---|---|---|
| `POST` | `/sdk/prompts/{prompt}/promote` | Make a version live |
| `POST` | `/sdk/prompts/{prompt}/rollback` | Go back to the previously live version (or a chosen one) |
| `GET` | `/sdk/prompts/{prompt}/promotions?limit=50` | History: who changed what is live, newest first |

### Promote

```bash
curl --fail-with-body -X POST https://api.lexio.studio/sdk/prompts/greeting/promote \
  -H "x-api-key: $LEXIO_PROMOTE_KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: deploy-4812-greeting" \
  -d '{"version_number": 7, "expected_current_version": 6}'
```

Body (exactly one of `version_id` / `version_number`; unknown fields are rejected):

| Field | Meaning |
|---|---|
| `version_number` or `version_id` | The version to make live |
| `expected_current_version` | Only act if this version is live right now, otherwise `409` and nothing changes |
| `dry_run` | Validate and report what would change, without changing it |

Response `200`:

```json
{
  "changed": true, "already_live": false, "dry_run": false,
  "action": "promote", "prompt_id": "…", "slug": "greeting",
  "from": { "id": "…", "version_number": 6 },
  "to":   { "id": "…", "version_number": 7 },
  "event_id": "…", "request_id": "…"
}
```

`from` is `null` for a first promotion. Promoting the version that is already live is a success with `"changed": false, "already_live": true`: nothing is written, no event, no webhook.

### Roll back

```bash
curl --fail-with-body -X POST https://api.lexio.studio/sdk/prompts/greeting/rollback \
  -H "x-api-key: $LEXIO_PROMOTE_KEY" -H "Content-Type: application/json" \
  -d '{"expected_current_version": 7}'
```

Body: optional `to_version` (a version number), `expected_current_version`, `dry_run`. With no `to_version` it returns to the version that was live before the **last promotion** of the current one. If there is nothing to go back to, or the last change was itself a rollback, it answers `409 no_rollback_target` rather than silently flipping back to the version you just rolled back from; pass `to_version` to choose one explicitly.

### Errors

| Status | Body | Meaning |
|---|---|---|
| `403` | `{"error": "missing_promote_scope"}` (key) / `insufficient_role` (user) | The caller may not promote |
| `404` | `{"error": "prompt_not_found"}` / `version_not_found` | Unknown, in another organisation, or outside the key's restriction |
| `409` | `{"error": "stale_expected_version", "current_version": 8}` | Someone changed what is live since your pipeline looked. Re-evaluate. |
| `409` | `{"error": "no_rollback_target"}` | Nothing to roll back to automatically |
| `422` | `{"error": "idempotency_key_reused"}` | Same `Idempotency-Key`, different request |
| `422` | `{"error": "invalid_idempotency_key"}` | Key not `[A-Za-z0-9_.:-]{1,128}` |

## 3. Making a pipeline safe

- **`expected_current_version`**: read the live version when your pipeline starts (`GET /sdk/prompts?slug=…` returns `version_number`) and send it. If anyone promotes in between, you get `409` instead of overwriting their change. The check and the change happen under one lock, so two racing jobs cannot both win.
- **`Idempotency-Key`**: send a stable key per run (for example the CI run id). A retry with the same key and body returns the first response with header `Idempotent-Replayed: true` and promotes once. Keys are kept for 24 hours and are scoped to your organisation. Only successful responses are stored, so a retry after a `409` is evaluated afresh.
- **`dry_run`**: use it in pull-request checks to confirm the key, the prompt and the version are valid.
- A `5xx` or network error is safe to retry with the same key.

### GitHub Actions

```yaml
name: Promote greeting prompt
on:
  workflow_dispatch:
    inputs:
      version: { description: "Prompt version to make live", required: true }

concurrency: promote-greeting   # one promotion at a time for this prompt

jobs:
  promote:
    runs-on: ubuntu-latest
    steps:
      - name: Promote
        env:
          LEXIO_API_KEY: ${{ secrets.LEXIO_PROMOTE_KEY }}
          VERSION: ${{ inputs.version }}
        run: |
          API=https://api.lexio.studio
          # What is live now (empty if nothing was ever promoted).
          LIVE=$(curl -fsS -H "x-api-key: $LEXIO_API_KEY" "$API/sdk/prompts?slug=greeting" | jq -r '.version_number // empty' || true)
          BODY=$(jq -n --argjson v "$VERSION" --arg live "$LIVE" \
            '{version_number: $v} + (if $live == "" then {} else {expected_current_version: ($live|tonumber)} end)')
          curl --fail-with-body -sS -X POST "$API/sdk/prompts/greeting/promote" \
            -H "x-api-key: $LEXIO_API_KEY" -H "Content-Type: application/json" \
            -H "Idempotency-Key: gh-${{ github.run_id }}-greeting" \
            -d "$BODY" | tee result.json
          jq -r '"Promoted greeting: v\(.from.version_number // "none") -> v\(.to.version_number) (request \(.request_id))"' result.json
```

The SDK command line offers the same (`lexio promote greeting --version 7 --expect 6`, `lexio rollback greeting`) from the SDK release after 1.1.0. Exit codes: `0` success or already live, `1` error, `2` usage, `3` conflict (stale `--expect`, nothing to roll back to). Use `--dry-run` to preview and `--json` for machine-readable output.

## 4. Webhooks

Subscribe a URL to `prompt.stable.updated` to be told whenever what is live changes (promotions and rollbacks alike, not no-ops or dry runs). Webhooks are created over the REST API with a dashboard (user) token: `POST /dashboard/webhooks` with `{"url": "https://…", "events": ["prompt.stable.updated"]}`; the response includes the `signing_secret`, shown once.

Rules for the URL: `https` only, no embedded credentials, and the host must resolve only to public addresses (private, loopback and link-local addresses are refused, both when you create the webhook and when it is delivered). Redirects are not followed.

Delivery is a `POST` with:

```json
{ "event": "prompt.stable.updated",
  "data": { "prompt_id": "…", "slug": "greeting", "action": "promote",
            "from_version": 6, "to_version": 7, "actor_type": "api_key", "request_id": "…" },
  "timestamp": "2026-11-30T10:00:00+00:00" }
```

Headers: `X-Lexio-Event`, `X-Lexio-Delivery` (unique per attempt), `X-Lexio-Timestamp` (unix seconds), `X-Lexio-Signature` (`sha256=` + HMAC-SHA256 of `"<timestamp>.<raw body>"` with your signing secret).

Verify before trusting it:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verify(rawBody, headers, secret) {
  const ts = headers['x-lexio-timestamp'];
  if (!ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;   // reject replays
  const expected = 'sha256=' + createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  const given = String(headers['x-lexio-signature'] ?? '');
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
```

Return any `2xx` quickly. A network error, `5xx`, `408` or `429` is retried up to 5 attempts in total with growing delays (about 10 s, 20 s, 40 s, 80 s); other `4xx` responses and redirects are final. Each attempt is recorded in `webhook_deliveries`.

## 5. Audit and tracing

Every promotion or rollback writes an immutable row to `promotion_events` (who, which key, from/to version, request id) and an audit event (`prompt_version.promote` / `prompt_version.rollback`) that appears on the Audit Log page. Each response carries `request_id` (also the `X-Request-ID` header); send your own `X-Request-ID` (for example the CI run id) to find it later. `GET /sdk/trace/{request_id}` returns the request, the jobs it queued and its audit events, and `GET /sdk/prompts/{prompt}/promotions` returns the history for a prompt.
