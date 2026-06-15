import {
  LexioAuthenticationError,
  LexioNetworkError,
  LexioRateLimitError,
} from './errors.js';
import type { LexioClientOptions } from './types.js';

const DEFAULT_BASE_URL = 'https://app.lexio.studio/functions/v1';
const RETRY_DELAYS_MS = [250, 500, 1000] as const;

export interface RegressionTestCase {
  /** Variable values to interpolate into the prompt template. */
  inputs?: Record<string, string>;
  /** Optional golden answer used by the evaluator as a reference. */
  referenceAnswer?: string;
}

export interface RegressionCaseResult {
  inputs: Record<string, string>;
  baselineOutput: string;
  candidateOutput: string;
  /** Normalised 0–1 score for the stable baseline output. */
  baselineScore: number;
  /** Normalised 0–1 score for the candidate output. */
  candidateScore: number;
  /** candidateScore − baselineScore. Negative means regression. */
  delta: number;
}

export interface RegressionOptions {
  promptSlug: string;
  /** Label assigned to the candidate version (e.g. "pr-42"). */
  candidateLabel?: string;
  /** Explicit version number for the candidate. Use instead of candidateLabel. */
  candidateVersion?: number;
  /** Model to run both versions against. Defaults to the first active model. */
  modelId?: string;
  /** Criteria for the LLM judge. Defaults to a single "quality" criterion. */
  evalCriteria?: Array<{ name: string; description?: string }>;
  testCases: RegressionTestCase[];
  /**
   * Minimum allowed delta (candidateScore − baselineScore).
   * Default 0 means the candidate must match or beat the baseline.
   * Set to -0.05 to tolerate up to a 5% drop.
   */
  threshold?: number;
}

export interface RegressionResult {
  /** True if delta >= threshold. */
  passed: boolean;
  promptSlug: string;
  baselineVersion: number;
  candidateVersion: number;
  /** Average normalised score (0–1) across all test cases for the baseline. */
  baselineScore: number;
  /** Average normalised score (0–1) across all test cases for the candidate. */
  candidateScore: number;
  /** candidateScore − baselineScore. Negative means regression. */
  delta: number;
  threshold: number;
  results: RegressionCaseResult[];
}

// ── Tollgate types ────────────────────────────────────────────────────────────

export interface TollgatePromptSpec {
  slug: string;
  /** Label assigned to the candidate version (e.g. "staging"). */
  candidateLabel?: string;
  /** Explicit candidate version number. Use instead of candidateLabel. */
  candidateVersion?: number;
  testCases: RegressionTestCase[];
  evalCriteria?: Array<{ name: string; description?: string }>;
}

export interface TollgateOptions {
  prompts: TollgatePromptSpec[];
  /** Model to run all prompts against. Defaults to first active model. */
  modelId?: string;
  /**
   * Minimum allowed delta applied to every prompt.
   * Default 0 — zero regression tolerance for deployment gates.
   */
  threshold?: number;
  /** Optional label included in the summary (e.g. "staging", "production"). */
  environment?: string;
}

export interface TollgatePromptResult extends RegressionResult {
  slug: string;
}

export interface TollgateResult {
  /** True only when every prompt passes. */
  passed: boolean;
  environment?: string;
  passedCount: number;
  failedCount: number;
  /** Human-readable one-liner, e.g. "2/3 prompts passed regression check". */
  summary: string;
  results: TollgatePromptResult[];
}

// ── PR commit check types ─────────────────────────────────────────────────────

export interface PRCommitOptions {
  promptSlug: string;
  /** PR number. The SDK forms candidateLabel = `pr-<prNumber>`. */
  prNumber: number;
  testCases: RegressionTestCase[];
  modelId?: string;
  evalCriteria?: Array<{ name: string; description?: string }>;
  /**
   * Minimum allowed delta.
   * Defaults to -0.05 (tolerate up to 5 % regression in PRs).
   */
  threshold?: number;
}

export interface PRCommitResult extends RegressionResult {
  prNumber: number;
  candidateLabel: string;
  /**
   * Single-line status string ready to log or surface as a commit status,
   * e.g. "✓ PASS my-prompt: +2.3% vs stable (v3)"
   * or  "✗ FAIL my-prompt: -6.1% vs stable (v3) — threshold: -5.0%"
   */
  statusLine: string;
}

// ── Client ────────────────────────────────────────────────────────────────────

export class LexioRegressionClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(options: LexioClientOptions = {}) {
    const key =
      options.apiKey ??
      (typeof process !== 'undefined' ? process.env['LEXIO_API_KEY'] : undefined);
    if (!key) {
      throw new LexioAuthenticationError(
        'No API key provided. Pass { apiKey } to LexioRegressionClient or set LEXIO_API_KEY.',
      );
    }
    this.apiKey = key;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
  }

  private async doFetch(path: string, init?: RequestInit): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          ...(init?.headers ?? {}),
        },
      });
    } catch (err) {
      throw new LexioNetworkError(
        `Network request failed: ${(err as Error).message}`,
        err as Error,
      );
    }
  }

  private async fetchWithRetry(path: string, init?: RequestInit): Promise<Response> {
    let res = await this.doFetch(path, init);

    for (const delay of RETRY_DELAYS_MS) {
      if (res.status !== 429) return res;

      const retryAfterSec = res.headers.get('Retry-After');
      const waitMs =
        retryAfterSec != null
          ? Math.max(parseInt(retryAfterSec, 10) * 1000, delay)
          : delay;

      await new Promise(r => setTimeout(r, waitMs));
      res = await this.doFetch(path, init);
    }

    if (res.status === 429) {
      const retryAfterSec = res.headers.get('Retry-After');
      throw new LexioRateLimitError(
        'Rate limit exceeded after 3 retries.',
        retryAfterSec != null ? parseInt(retryAfterSec, 10) * 1000 : undefined,
      );
    }

    return res;
  }

  /**
   * Gate a deployment pipeline by checking multiple prompts in parallel.
   * All prompts must pass for `result.passed` to be `true`.
   *
   * Failed individual checks are collected and never throw — inspect
   * `result.results` for per-prompt details.
   */
  async checkPipelineTollgate(options: TollgateOptions): Promise<TollgateResult> {
    const threshold = options.threshold ?? 0;

    const settled = await Promise.allSettled(
      options.prompts.map(spec =>
        this.checkRegression({
          promptSlug: spec.slug,
          candidateLabel: spec.candidateLabel,
          candidateVersion: spec.candidateVersion,
          modelId: options.modelId,
          evalCriteria: spec.evalCriteria,
          testCases: spec.testCases,
          threshold,
        }).then(r => ({ ...r, slug: spec.slug } as TollgatePromptResult)),
      ),
    );

    const results: TollgatePromptResult[] = settled.map((s, i) => {
      if (s.status === 'fulfilled') return s.value;
      // Surface API/network errors as a failed tollgate entry
      return {
        passed: false,
        slug: options.prompts[i].slug,
        promptSlug: options.prompts[i].slug,
        baselineVersion: 0,
        candidateVersion: 0,
        baselineScore: 0,
        candidateScore: 0,
        delta: -1,
        threshold,
        results: [],
      };
    });

    const passedCount = results.filter(r => r.passed).length;
    const failedCount = results.length - passedCount;
    const passed = failedCount === 0;
    const env = options.environment;

    const summary = passed
      ? `All ${passedCount} prompt${passedCount !== 1 ? 's' : ''} passed regression check${env ? ` (${env})` : ''}.`
      : `${failedCount} of ${results.length} prompt${results.length !== 1 ? 's' : ''} failed regression check${env ? ` (${env})` : ''}.`;

    return { passed, environment: env, passedCount, failedCount, summary, results };
  }

  /**
   * Quick regression check designed for PR commit hooks.
   * The candidate label is formed automatically as `pr-<prNumber>`.
   * Default threshold is -0.05 (5 % slack), looser than the deployment gate.
   *
   * Use `result.statusLine` as a log message or commit-status description.
   */
  async checkPRCommit(options: PRCommitOptions): Promise<PRCommitResult> {
    const threshold = options.threshold ?? -0.05;
    const candidateLabel = `pr-${options.prNumber}`;

    const base = await this.checkRegression({
      promptSlug: options.promptSlug,
      candidateLabel,
      modelId: options.modelId,
      evalCriteria: options.evalCriteria,
      testCases: options.testCases,
      threshold,
    });

    const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
    const sign = base.delta >= 0 ? '+' : '';
    const icon = base.passed ? '✓' : '✗';
    const verdict = base.passed ? 'PASS' : 'FAIL';
    let statusLine =
      `${icon} ${verdict} ${options.promptSlug}: ${sign}${pct(base.delta)} vs stable (v${base.baselineVersion})`;
    if (!base.passed) statusLine += ` — threshold: ${pct(threshold)}`;

    return { ...base, prNumber: options.prNumber, candidateLabel, statusLine };
  }

  /**
   * Run both the stable baseline and the candidate version of a prompt against
   * every test case, score each output with the LLM judge, and return an
   * aggregated pass/fail verdict.
   *
   * Throws if the API returns an error. Inspect `result.passed` and `result.delta`
   * to decide whether to fail CI.
   */
  async checkRegression(options: RegressionOptions): Promise<RegressionResult> {
    if (options.candidateLabel == null && options.candidateVersion == null) {
      throw new Error('Either candidateLabel or candidateVersion is required.');
    }

    const res = await this.fetchWithRetry('/prompt-regression', {
      method: 'POST',
      body: JSON.stringify({
        prompt_slug: options.promptSlug,
        candidate_label: options.candidateLabel ?? null,
        candidate_version: options.candidateVersion ?? null,
        model_id: options.modelId ?? null,
        eval_criteria: options.evalCriteria ?? null,
        test_cases: options.testCases.map(tc => ({
          inputs: tc.inputs ?? {},
          reference_answer: tc.referenceAnswer ?? null,
        })),
        threshold: options.threshold ?? 0,
      }),
    });

    if (res.status === 401) throw new LexioAuthenticationError();
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new LexioNetworkError(
        `Unexpected API error (${res.status}): ${body.error ?? res.statusText}`,
      );
    }

    const data = (await res.json()) as {
      passed: boolean;
      prompt_slug: string;
      baseline_version: number;
      candidate_version: number;
      baseline_score: number;
      candidate_score: number;
      delta: number;
      threshold: number;
      results: Array<{
        inputs: Record<string, string>;
        baseline_output: string;
        candidate_output: string;
        baseline_score: number;
        candidate_score: number;
        delta: number;
      }>;
    };

    return {
      passed: data.passed,
      promptSlug: data.prompt_slug,
      baselineVersion: data.baseline_version,
      candidateVersion: data.candidate_version,
      baselineScore: data.baseline_score,
      candidateScore: data.candidate_score,
      delta: data.delta,
      threshold: data.threshold,
      results: data.results.map(r => ({
        inputs: r.inputs,
        baselineOutput: r.baseline_output,
        candidateOutput: r.candidate_output,
        baselineScore: r.baseline_score,
        candidateScore: r.candidate_score,
        delta: r.delta,
      })),
    };
  }
}
