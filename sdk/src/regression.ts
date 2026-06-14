import {
  LexioAuthenticationError,
  LexioNetworkError,
  LexioRateLimitError,
} from './errors.js';
import type { LexioClientOptions } from './types.js';

const DEFAULT_BASE_URL = 'https://api.lexio.dev/functions/v1';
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
