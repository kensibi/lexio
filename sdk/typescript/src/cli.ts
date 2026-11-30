#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { LexioClient } from './client.js';
import { LexioConflictError } from './errors.js';
import type { PromotionResult } from './types.js';

// Exit codes: 0 ok / no-op, 1 failure, 2 usage error, 3 conflict (stale --expect, nothing to roll back to).
const EXIT_USAGE = 2;
const EXIT_CONFLICT = 3;

const CREDS_DIR = join(homedir(), '.lexio');
const CREDS_FILE = join(CREDS_DIR, 'credentials');

function loadApiKey(): string | undefined {
  if (process.env.LEXIO_API_KEY) return process.env.LEXIO_API_KEY;
  if (existsSync(CREDS_FILE)) {
    try {
      const creds = JSON.parse(readFileSync(CREDS_FILE, 'utf8'));
      return creds.api_key;
    } catch { /* ignore */ }
  }
  return undefined;
}

function saveApiKey(key: string): void {
  mkdirSync(CREDS_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(CREDS_FILE, JSON.stringify({ api_key: key }), { mode: 0o600 });
}

function client(): LexioClient {
  const key = loadApiKey();
  if (!key) {
    console.error('No API key found. Run: lexio login');
    process.exit(2);
  }
  // LEXIO_BASE_URL: self-hosted or test deployments; defaults to https://api.lexio.studio.
  return new LexioClient({ apiKey: key, baseUrl: process.env.LEXIO_BASE_URL || undefined });
}

function printTable(rows: string[][]): void {
  if (!rows.length) return;
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i] ?? '').length)));
  const sep = widths.map((w) => '-'.repeat(w)).join('  ');
  for (const row of rows) {
    console.log(row.map((cell, i) => String(cell ?? '').padEnd(widths[i])).join('  '));
    if (row === rows[0]) console.log(sep);
  }
}

async function cmdLogin(): Promise<void> {
  const readline = await import('node:readline/promises');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const key = (await rl.question('Paste your Lexio API key: ')).trim();
  rl.close();
  if (!key.startsWith('lx_')) {
    console.error('Invalid key format. API keys begin with lx_');
    process.exit(2);
  }
  saveApiKey(key);
  console.log('Credentials saved to', CREDS_FILE);
}

async function cmdStatus(): Promise<void> {
  const e = await client().checkEntitlement();
  console.log(`Plan:         ${e.plan}`);
  console.log(`Used:         ${e.usedTokens.toLocaleString()} tokens`);
  console.log(`Limit:        ${e.limitTokens.toLocaleString()} tokens`);
  console.log(`Remaining:    ${e.remainingTokens.toLocaleString()} tokens`);
}

async function cmdGetPrompt(args: string[]): Promise<void> {
  const slug = args.shift();
  if (!slug) { console.error('Usage: lexio get-prompt <slug> [--tag TAG] [--version N] [--var k=v] [--json]'); process.exit(1); }

  let tag: string | undefined;
  let version: number | undefined;
  const variables: Record<string, string> = {};
  let jsonOutput = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--tag') tag = args[++i];
    else if (args[i] === '--version') version = parseInt(args[++i]);
    else if (args[i] === '--var') { const [k, ...v] = args[++i].split('='); variables[k] = v.join('='); }
    else if (args[i] === '--json') jsonOutput = true;
  }

  const result = await client().getPrompt(slug, { tag, version, variables });
  if (jsonOutput) { console.log(JSON.stringify(result, null, 2)); return; }
  console.log(`slug:    ${result.slug}`);
  console.log(`version: ${result.version}${result.tag ? `  tag: ${result.tag}` : ''}`);
  console.log('');
  console.log(result.text);
}

async function cmdListPrompts(args: string[]): Promise<void> {
  const tags: string[] = [];
  let jsonOutput = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--tag') tags.push(args[++i]);
    else if (args[i] === '--json') jsonOutput = true;
  }

  const result = await client().listPrompts({ tags: tags.length ? tags : undefined });
  if (jsonOutput) { console.log(JSON.stringify(result, null, 2)); return; }

  const rows: string[][] = [['SLUG', 'LATEST VERSION', 'TAGS', 'UPDATED']];
  for (const p of result.data) {
    rows.push([p.slug, String(p.latestVersion), (p.tags ?? []).join(',') || '-', p.updatedAt.slice(0, 10)]);
  }
  printTable(rows);
  console.log(`\n${result.total} prompt(s)`);
}

async function cmdRunTests(args: string[]): Promise<void> {
  let configFile: string | undefined;
  const promptEntries: Array<{ slug: string; tag?: string }> = [];
  let currentTag: string | undefined;
  const modelIds: string[] = [];
  let evaluator = false;
  let reference: string | undefined;
  let asyncMode = false;
  let wait = false;
  let outputFile: string | undefined;
  let format: 'table' | 'json' = 'table';
  let maxCost: number | undefined;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--config') configFile = args[++i];
    else if (args[i] === '--prompt') promptEntries.push({ slug: args[++i], tag: currentTag });
    else if (args[i] === '--tag') currentTag = args[++i];
    else if (args[i] === '--model') modelIds.push(args[++i]);
    else if (args[i] === '--evaluator') evaluator = true;
    else if (args[i] === '--reference') reference = args[++i];
    else if (args[i] === '--async') asyncMode = true;
    else if (args[i] === '--wait') { asyncMode = true; wait = true; }
    else if (args[i] === '--output') outputFile = args[++i];
    else if (args[i] === '--format') format = args[++i] as 'table' | 'json';
    else if (args[i] === '--max-cost') maxCost = parseFloat(args[++i]);
  }

  let config: { prompts: Array<{ slug?: string; tag?: string; variables?: Record<string, string> }>; models: string[]; evaluator?: boolean; referenceAnswer?: string };

  if (configFile) {
    config = JSON.parse(readFileSync(configFile, 'utf8'));
  } else {
    if (!promptEntries.length) { console.error('--prompt or --config required'); process.exit(1); }
    if (!modelIds.length) { console.error('--model required'); process.exit(1); }
    config = { prompts: promptEntries, models: modelIds, evaluator, referenceAnswer: reference };
  }

  const c = client();
  let result = await c.runTests({
    prompts: config.prompts,
    models: config.models ?? modelIds,
    evaluator: config.evaluator ?? evaluator,
    referenceAnswer: config.referenceAnswer ?? reference,
    async: asyncMode,
    maxEstimatedCostUsd: maxCost,
  });

  if (wait && result.status === 'queued') {
    console.log(`Job queued: ${result.runId}. Waiting for completion...`);
    result = await c.waitForResult(result.runId);
  }

  if (outputFile) writeFileSync(outputFile, JSON.stringify(result, null, 2));

  if (format === 'json') { console.log(JSON.stringify(result, null, 2)); return; }

  if (result.status === 'queued') {
    console.log(`Queued. run_id: ${result.runId}`);
    console.log('Use: lexio get-result ' + result.runId + ' --wait');
    return;
  }

  const rows: string[][] = [['PROMPT', 'TAG', 'MODEL', 'SCORE', 'TOKENS', 'COST']];
  for (const r of result.results) {
    rows.push([
      r.promptSlug ?? '-',
      r.promptTag ?? '-',
      r.modelId,
      r.evaluatorScore ? r.evaluatorScore.compositeScore.toFixed(2) : '-',
      String(r.totalTokens),
      `$${r.estimatedCostUsd.toFixed(4)}`,
    ]);
  }
  printTable(rows);
}

async function cmdGetResult(args: string[]): Promise<void> {
  const runId = args.shift();
  if (!runId) { console.error('Usage: lexio get-result <runId> [--wait] [--format table|json]'); process.exit(1); }

  let wait = false;
  let format: 'table' | 'json' = 'table';
  let timeoutSec = 120;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--wait') wait = true;
    else if (args[i] === '--format') format = args[++i] as 'table' | 'json';
    else if (args[i] === '--timeout') timeoutSec = parseInt(args[++i]);
  }

  const c = client();
  let result = await c.getResult(runId);

  if (wait && (result.status === 'queued' || result.status === 'running')) {
    console.log(`Status: ${result.status}. Waiting...`);
    result = await c.waitForResult(runId, { timeoutMs: timeoutSec * 1000 });
  }

  if (format === 'json') { console.log(JSON.stringify(result, null, 2)); return; }

  console.log(`Status: ${result.status}`);
  if (!result.results.length) return;

  const rows: string[][] = [['MODEL', 'SCORE', 'TOKENS', 'COST', 'LATENCY']];
  for (const r of result.results) {
    rows.push([
      r.modelId,
      r.evaluatorScore ? r.evaluatorScore.compositeScore.toFixed(2) : '-',
      String(r.totalTokens),
      `$${r.estimatedCostUsd.toFixed(4)}`,
      `${r.latencyMs}ms`,
    ]);
  }
  printTable(rows);
}

function usageError(message: string): never {
  console.error(message);
  process.exit(EXIT_USAGE);
}

function parseIntFlag(flag: string, value: string | undefined): number {
  const n = Number(value);
  if (value === undefined || !Number.isInteger(n) || n < 1) usageError(`${flag} needs a positive whole number`);
  return n;
}

function printPromotion(r: PromotionResult): void {
  const from = r.from ? `v${r.from.versionNumber}` : 'none';
  const to = `v${r.to.versionNumber}`;
  const verb = r.action === 'rollback' ? 'roll back' : 'promote';
  if (r.dryRun) {
    console.log(r.alreadyLive
      ? `Dry run: ${r.slug} ${to} is already live; nothing would change`
      : `Dry run: would ${verb} ${r.slug}: ${from} -> ${to}`);
  } else if (r.alreadyLive) {
    console.log(`${r.slug} ${to} is already live; nothing changed`);
  } else {
    console.log(`${r.action === 'rollback' ? 'Rolled back' : 'Promoted'} ${r.slug}: ${from} -> ${to}`);
  }
  if (r.requestId) console.log(`request: ${r.requestId}`);
}

async function cmdPromote(args: string[]): Promise<void> {
  const slug = args.shift();
  const usage = 'Usage: lexio promote <slug> --version N [--expect M] [--dry-run] [--idempotency-key K] [--json]';
  if (!slug || slug.startsWith('--')) usageError(usage);

  let version: number | undefined;
  let expect: number | undefined;
  let dryRun = false;
  let idempotencyKey: string | undefined;
  let jsonOutput = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--version') version = parseIntFlag('--version', args[++i]);
    else if (args[i] === '--expect') expect = parseIntFlag('--expect', args[++i]);
    else if (args[i] === '--dry-run') dryRun = true;
    else if (args[i] === '--idempotency-key') idempotencyKey = args[++i];
    else if (args[i] === '--json') jsonOutput = true;
    else usageError(`Unknown option ${args[i]}\n${usage}`);
  }
  if (version === undefined) usageError(`--version is required\n${usage}`);

  const result = await client().promote(slug, { version, expectCurrentVersion: expect, dryRun, idempotencyKey });
  if (jsonOutput) console.log(JSON.stringify(result, null, 2));
  else printPromotion(result);
}

async function cmdRollback(args: string[]): Promise<void> {
  const slug = args.shift();
  const usage = 'Usage: lexio rollback <slug> [--to N] [--expect M] [--dry-run] [--idempotency-key K] [--json]';
  if (!slug || slug.startsWith('--')) usageError(usage);

  let toVersion: number | undefined;
  let expect: number | undefined;
  let dryRun = false;
  let idempotencyKey: string | undefined;
  let jsonOutput = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--to') toVersion = parseIntFlag('--to', args[++i]);
    else if (args[i] === '--expect') expect = parseIntFlag('--expect', args[++i]);
    else if (args[i] === '--dry-run') dryRun = true;
    else if (args[i] === '--idempotency-key') idempotencyKey = args[++i];
    else if (args[i] === '--json') jsonOutput = true;
    else usageError(`Unknown option ${args[i]}\n${usage}`);
  }

  const result = await client().rollback(slug, { toVersion, expectCurrentVersion: expect, dryRun, idempotencyKey });
  if (jsonOutput) console.log(JSON.stringify(result, null, 2));
  else printPromotion(result);
}

async function main(): Promise<void> {
  const [, , cmd, ...rest] = process.argv;

  try {
    switch (cmd) {
      case 'login': await cmdLogin(); break;
      case 'status': await cmdStatus(); break;
      case 'get-prompt': await cmdGetPrompt(rest); break;
      case 'list-prompts': await cmdListPrompts(rest); break;
      case 'run-tests': await cmdRunTests(rest); break;
      case 'get-result': await cmdGetResult(rest); break;
      case 'promote': await cmdPromote(rest); break;
      case 'rollback': await cmdRollback(rest); break;
      default:
        console.log(`Lexio CLI

Commands:
  login                     Save API key to ~/.lexio/credentials
  status                    Show plan, quota, and BYOK status
  get-prompt <slug>         Fetch and print a prompt
  list-prompts              List available prompts
  run-tests                 Run prompts against models
  get-result <runId>        Fetch result of an async run
  promote <slug>            Make a version live (key needs the promote scope)
  rollback <slug>           Go back to the previous live version

Exit codes: 0 ok, 1 error, 2 usage, 3 conflict (stale --expect / nothing to roll back to).
Run lexio <command> --help for flags.`);
        if (cmd) process.exit(1);
    }
  } catch (err) {
    console.error((err as Error).message);
    process.exit(err instanceof LexioConflictError ? EXIT_CONFLICT : 1);
  }
}

main();
