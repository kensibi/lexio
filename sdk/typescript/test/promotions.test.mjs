// Run with: npm test  (builds first; tests the compiled output in ../dist)
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { LexioClient, LexioConflictError, LexioEntitlementError, LexioPromptNotFoundError } from '../dist/index.js';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');

const RESULT = {
  changed: true, already_live: false, dry_run: false, prompt_id: 'p1', slug: 'greet', action: 'promote',
  from: { id: 'v1', version_number: 1 }, to: { id: 'v2', version_number: 2 }, event_id: 'evt-1', request_id: 'req-1',
};

let calls;
let realFetch;

function stubFetch(handler) {
  calls = [];
  globalThis.fetch = async (url, init) => {
    const call = { url: String(url), method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    return handler(call, calls.length);
  };
}

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const client = () => new LexioClient({ apiKey: 'lx_test', baseUrl: 'https://api.example.test' });

beforeEach(() => { realFetch = globalThis.fetch; });
afterEach(() => { globalThis.fetch = realFetch; });

test('promote posts the version, the guard and a generated idempotency key, and returns camelCase', async () => {
  stubFetch(() => json(200, RESULT));
  const out = await client().promote('greet', { version: 2, expectCurrentVersion: 1 });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.test/sdk/prompts/greet/promote');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['x-api-key'], 'lx_test');
  assert.match(calls[0].headers['Idempotency-Key'], /^[A-Za-z0-9_.:-]{8,128}$/);
  assert.deepEqual(calls[0].body, { version_number: 2, expected_current_version: 1, dry_run: false });
  assert.deepEqual(out, {
    promptId: 'p1', slug: 'greet', action: 'promote', changed: true, alreadyLive: false, dryRun: false,
    from: { id: 'v1', versionNumber: 1 }, to: { id: 'v2', versionNumber: 2 }, eventId: 'evt-1', requestId: 'req-1',
  });
});

test('promote uses the idempotency key the caller supplies', async () => {
  stubFetch(() => json(200, RESULT));
  await client().promote('greet', { version: 2, idempotencyKey: 'ci-run-42' });
  assert.equal(calls[0].headers['Idempotency-Key'], 'ci-run-42');
});

test('promote omits expected_current_version when not given and sends dry_run when asked', async () => {
  stubFetch(() => json(200, { ...RESULT, changed: false, dry_run: true, event_id: null }));
  const out = await client().promote('greet', { version: 2, dryRun: true });
  assert.deepEqual(calls[0].body, { version_number: 2, dry_run: true });
  assert.equal(out.dryRun, true);
  assert.equal(out.eventId, null);
});

test('a first promotion has no previous version', async () => {
  stubFetch(() => json(200, { ...RESULT, from: null }));
  assert.equal((await client().promote('greet', { version: 1 })).from, null);
});

test('the slug is URL-encoded', async () => {
  stubFetch(() => json(200, RESULT));
  await client().promote('we ird/slug', { version: 2 });
  assert.equal(calls[0].url, 'https://api.example.test/sdk/prompts/we%20ird%2Fslug/promote');
});

test('an SDK retry after a network error reuses the same idempotency key', async () => {
  stubFetch((_call, n) => { if (n === 1) throw new TypeError('socket hang up'); return json(200, RESULT); });
  await client().promote('greet', { version: 2 });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers['Idempotency-Key'], calls[1].headers['Idempotency-Key']);
});

test('a stale expectation is a LexioConflictError carrying the live version, and is not retried', async () => {
  stubFetch(() => json(409, { error: 'stale_expected_version', current_version: 3 }));
  await assert.rejects(
    client().promote('greet', { version: 2, expectCurrentVersion: 1 }),
    (err) => {
      assert.ok(err instanceof LexioConflictError);
      assert.equal(err.code, 'stale_expected_version');
      assert.equal(err.currentVersion, 3);
      assert.equal(err.status, 409);
      return true;
    },
  );
  assert.equal(calls.length, 1);
});

test('rollback with nothing to roll back to is a LexioConflictError without a current version', async () => {
  stubFetch(() => json(409, { error: 'no_rollback_target' }));
  await assert.rejects(client().rollback('greet'), (err) => {
    assert.ok(err instanceof LexioConflictError);
    assert.equal(err.code, 'no_rollback_target');
    assert.equal(err.currentVersion, undefined);
    return true;
  });
});

test('rollback sends only what was asked for', async () => {
  stubFetch(() => json(200, { ...RESULT, action: 'rollback' }));
  await client().rollback('greet');
  assert.deepEqual(calls[0].body, { dry_run: false });
  await client().rollback('greet', { toVersion: 1, expectCurrentVersion: 2, dryRun: true });
  assert.deepEqual(calls[1].body, { to_version: 1, expected_current_version: 2, dry_run: true });
  assert.equal(calls[1].url, 'https://api.example.test/sdk/prompts/greet/rollback');
});

test('a key without the promote scope surfaces the server reason', async () => {
  stubFetch(() => json(403, { error: 'missing_promote_scope' }));
  await assert.rejects(client().promote('greet', { version: 2 }), (err) => {
    assert.ok(err instanceof LexioEntitlementError);
    assert.match(err.message, /missing_promote_scope/);
    return true;
  });
});

test('an unknown prompt is LexioPromptNotFoundError', async () => {
  stubFetch(() => json(404, { error: 'prompt_not_found' }));
  await assert.rejects(client().promote('nope', { version: 2 }), LexioPromptNotFoundError);
});

test('concurrent promotions that differ only by idempotency key are not merged', async () => {
  stubFetch(() => json(200, RESULT));
  const c = client();
  await Promise.all([
    c.promote('greet', { version: 2, idempotencyKey: 'a' }),
    c.promote('greet', { version: 2, idempotencyKey: 'b' }),
  ]);
  assert.equal(calls.length, 2);
});

test('listPromotions maps history rows and passes the limit', async () => {
  stubFetch(() => json(200, { data: [
    { id: 'e2', kind: 'rollback', from_version_number: 2, to_version_number: 1, actor_type: 'user', actor_id: 'u1',
      api_key_id: null, request_id: 'r2', created_at: '2026-11-30T10:00:00Z' },
  ] }));
  const rows = await client().listPromotions('greet', { limit: 10 });
  assert.equal(calls[0].url, 'https://api.example.test/sdk/prompts/greet/promotions?limit=10');
  assert.deepEqual(rows, [{
    id: 'e2', kind: 'rollback', fromVersion: 2, toVersion: 1, actorType: 'user', actorId: 'u1',
    apiKeyId: null, requestId: 'r2', createdAt: '2026-11-30T10:00:00Z',
  }]);
});

// ------------------------------------------------------------------------ CLI
function withServer(handler) {
  return new Promise((resolve) => {
    const requests = [];
    const server = createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        requests.push({ method: req.method, url: req.url, headers: req.headers, body: data ? JSON.parse(data) : undefined });
        const [status, body] = handler(requests.length, req);
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, requests, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

function runCli(args, env) {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH, HOME: '/nonexistent', ...env } }, (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, stdout, stderr });
    });
  });
}

test('cli promote: success exits 0 and prints the new live version and request id', async () => {
  const { server, requests, url } = await withServer(() => [200, RESULT]);
  try {
    const r = await runCli(['promote', 'greet', '--version', '2', '--expect', '1'], { LEXIO_API_KEY: 'lx_test', LEXIO_BASE_URL: url });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /v1 -> v2/);
    assert.match(r.stdout, /req-1/);
    assert.deepEqual(requests[0].body, { version_number: 2, expected_current_version: 1, dry_run: false });
    assert.ok(requests[0].headers['idempotency-key']);
  } finally { server.close(); }
});

test('cli promote: --dry-run is sent and reported as a dry run', async () => {
  const { server, requests, url } = await withServer(() => [200, { ...RESULT, changed: false, dry_run: true, event_id: null }]);
  try {
    const r = await runCli(['promote', 'greet', '--version', '2', '--dry-run'], { LEXIO_API_KEY: 'lx_test', LEXIO_BASE_URL: url });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(requests[0].body.dry_run, true);
    assert.match(r.stdout, /dry run/i);
  } finally { server.close(); }
});

test('cli promote: already live is success (exit 0) and says so', async () => {
  const { server, url } = await withServer(() => [200, { ...RESULT, changed: false, already_live: true, event_id: null }]);
  try {
    const r = await runCli(['promote', 'greet', '--version', '2'], { LEXIO_API_KEY: 'lx_test', LEXIO_BASE_URL: url });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /already live/i);
  } finally { server.close(); }
});

test('cli promote: a stale expectation exits 3 and tells the pipeline the live version', async () => {
  const { server, url } = await withServer(() => [409, { error: 'stale_expected_version', current_version: 3 }]);
  try {
    const r = await runCli(['promote', 'greet', '--version', '2', '--expect', '1'], { LEXIO_API_KEY: 'lx_test', LEXIO_BASE_URL: url });
    assert.equal(r.code, 3);
    assert.match(r.stderr, /stale_expected_version/);
    assert.match(r.stderr, /3/);
  } finally { server.close(); }
});

test('cli promote: a missing --version is a usage error (exit 2) and sends nothing', async () => {
  const { server, requests, url } = await withServer(() => [200, RESULT]);
  try {
    const r = await runCli(['promote', 'greet'], { LEXIO_API_KEY: 'lx_test', LEXIO_BASE_URL: url });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /--version/);
    assert.equal(requests.length, 0);
  } finally { server.close(); }
});

test('cli rollback: no target exits 3', async () => {
  const { server, url } = await withServer(() => [409, { error: 'no_rollback_target' }]);
  try {
    const r = await runCli(['rollback', 'greet'], { LEXIO_API_KEY: 'lx_test', LEXIO_BASE_URL: url });
    assert.equal(r.code, 3);
    assert.match(r.stderr, /no_rollback_target/);
  } finally { server.close(); }
});

test('cli rollback: --to and --expect are sent', async () => {
  const { server, requests, url } = await withServer(() => [200, { ...RESULT, action: 'rollback' }]);
  try {
    const r = await runCli(['rollback', 'greet', '--to', '1', '--expect', '2'], { LEXIO_API_KEY: 'lx_test', LEXIO_BASE_URL: url });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(requests[0].body, { to_version: 1, expected_current_version: 2, dry_run: false });
  } finally { server.close(); }
});

test('cli promote: any other failure exits 1', async () => {
  const { server, url } = await withServer(() => [403, { error: 'missing_promote_scope' }]);
  try {
    const r = await runCli(['promote', 'greet', '--version', '2'], { LEXIO_API_KEY: 'lx_test', LEXIO_BASE_URL: url });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /missing_promote_scope/);
  } finally { server.close(); }
});
