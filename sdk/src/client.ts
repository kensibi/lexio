import {
  LexioAuthenticationError,
  LexioNetworkError,
  LexioPromptNotFoundError,
  LexioRateLimitError,
} from './errors.js';
import { interpolate } from './interpolate.js';
import type {
  ComparisonResponse,
  ComparisonSummary,
  LexioClientOptions,
  ListComparisonsOptions,
  ListPromptsOptions,
  PromptResponse,
  PromptSummary,
  QuotaStatus,
  RawPromptData,
  SubmitComparisonOptions,
} from './types.js';

const DEFAULT_BASE_URL = 'https://api.lexio.studio';
const RETRY_DELAYS_MS = [250, 500, 1000] as const;

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

export class LexioClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly promptCache: Map<string, CacheEntry<RawPromptData>> | null;
  private readonly cacheTtlMs: number;

  constructor(options: LexioClientOptions = {}) {
    const key =
      options.apiKey ??
      (typeof process !== 'undefined' ? process.env['LEXIO_API_KEY'] : undefined);
    if (!key) {
      throw new LexioAuthenticationError(
        'No API key provided. Pass { apiKey } to LexioClient or set the LEXIO_API_KEY environment variable.',
      );
    }
    this.apiKey = key;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
    this.promptCache = options.cache !== false ? new Map() : null;
    this.cacheTtlMs = options.cacheTtlMs ?? 60_000;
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

      await sleep(waitMs);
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

  private getCached(key: string): RawPromptData | null {
    if (!this.promptCache) return null;
    const entry = this.promptCache.get(key);
    if (!entry || entry.expiresAt <= Date.now()) {
      this.promptCache.delete(key);
      return null;
    }
    return entry.data;
  }

  private setCached(key: string, data: RawPromptData): void {
    if (!this.promptCache) return;
    this.promptCache.set(key, { data, expiresAt: Date.now() + this.cacheTtlMs });
  }

  /**
   * Fetch the active stable version of a prompt and interpolate the provided
   * variables into the template. The raw template is cached locally (TTL: 60s
   * by default) to minimise network round-trips in high-throughput apps.
   */
  async getPrompt(
    slug: string,
    variables: Record<string, string> = {},
    label = 'stable',
  ): Promise<PromptResponse> {
    const cacheKey = `${slug}:${label}`;
    const cached = this.getCached(cacheKey);
    if (cached) {
      return buildPromptResponse(cached, variables);
    }

    const res = await this.fetchWithRetry(
      `/sdk/prompts?slug=${encodeURIComponent(slug)}&label=${encodeURIComponent(label)}`,
    );

    if (res.status === 401) throw new LexioAuthenticationError();
    if (res.status === 404) throw new LexioPromptNotFoundError(slug);
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new LexioNetworkError(
        `Unexpected API error (${res.status}): ${body.error ?? res.statusText}`,
      );
    }

    const data = (await res.json()) as RawPromptData;
    this.setCached(cacheKey, data);
    return buildPromptResponse(data, variables);
  }

  /**
   * Submit an A/B evaluation job asynchronously. Returns a tracking ID that
   * can be used to query results once the job is complete.
   */
  async submitComparison(options: SubmitComparisonOptions): Promise<ComparisonResponse> {
    if (!options.promptVersionId && !options.rawPromptText) {
      throw new Error('Either promptVersionId or rawPromptText is required.');
    }

    const res = await this.fetchWithRetry('/sdk/comparisons', {
      method: 'POST',
      body: JSON.stringify({
        prompt_version_id: options.promptVersionId ?? null,
        raw_prompt_text: options.rawPromptText ?? null,
        model_ids: options.modelIds,
        variables: options.variableValues ?? {},
      }),
    });

    if (res.status === 401) throw new LexioAuthenticationError();
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new LexioNetworkError(
        `Unexpected API error (${res.status}): ${body.error ?? res.statusText}`,
      );
    }

    const data = (await res.json()) as { comparison_id: string; status: string };
    return { comparisonId: data.comparison_id, status: 'pending' };
  }

  /** List stable prompts available to the authenticated API key. */
  async listPrompts(options: ListPromptsOptions = {}): Promise<PromptSummary[]> {
    const params = new URLSearchParams();
    options.tags?.forEach(t => params.append('tags', t));
    if (options.limit != null) params.set('limit', String(options.limit));
    if (options.offset != null) params.set('offset', String(options.offset));

    const query = params.toString();
    const res = await this.fetchWithRetry(`/sdk/prompts${query ? `?${query}` : ''}`);

    if (res.status === 401) throw new LexioAuthenticationError();
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new LexioNetworkError(
        `Unexpected API error (${res.status}): ${body.error ?? res.statusText}`,
      );
    }

    const data = (await res.json()) as {
      data: Array<{
        id: string;
        slug: string;
        name: string;
        description: string | null;
        tags: string[];
        created_at: string;
      }>;
    };

    return data.data.map(p => ({
      promptId: p.id,
      slug: p.slug,
      name: p.name,
      description: p.description,
      tags: p.tags,
      createdAt: p.created_at,
    }));
  }

  /** List recent comparisons and their results for observability. */
  async listComparisons(options: ListComparisonsOptions = {}): Promise<ComparisonSummary[]> {
    const params = new URLSearchParams();
    if (options.promptSlug) params.set('prompt_slug', options.promptSlug);
    if (options.limit != null) params.set('limit', String(options.limit));

    const query = params.toString();
    const res = await this.fetchWithRetry(`/sdk/comparisons${query ? `?${query}` : ''}`);

    if (res.status === 401) throw new LexioAuthenticationError();
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new LexioNetworkError(
        `Unexpected API error (${res.status}): ${body.error ?? res.statusText}`,
      );
    }

    const data = (await res.json()) as {
      data: Array<{
        id: string;
        prompt_version_id: string | null;
        status: string;
        model_ids: string[];
        created_at: string;
        completed_at: string | null;
        prompt_slug: string | null;
      }>;
    };

    return data.data.map(c => ({
      comparisonId: c.id,
      promptVersionId: c.prompt_version_id,
      status: c.status,
      modelIds: c.model_ids,
      createdAt: c.created_at,
      completedAt: c.completed_at,
      results: [],
    }));
  }

  /** Check your organisation's current token usage and API rate limit status. */
  async getQuotaStatus(): Promise<QuotaStatus> {
    const res = await this.fetchWithRetry('/sdk/quotas');

    if (res.status === 401) throw new LexioAuthenticationError();
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new LexioNetworkError(
        `Unexpected API error (${res.status}): ${body.error ?? res.statusText}`,
      );
    }

    const data = (await res.json()) as {
      plan: string;
      used_tokens: number;
      limit_tokens: number;
      remaining_tokens: number;
    };

    return {
      plan: data.plan,
      tokensUsedThisMonth: data.used_tokens,
      monthlyTokenLimit: data.limit_tokens,
      tokensRemaining: data.remaining_tokens,
      requestsRemainingThisMinute: null,
      requestLimitPerMinute: null,
      resetAt: null,
    };
  }
}

function buildPromptResponse(data: RawPromptData, variables: Record<string, string>): PromptResponse {
  return {
    promptId: data.prompt_id,
    slug: data.slug,
    versionId: data.version_id,
    versionNumber: data.version_number,
    label: data.label,
    text: interpolate(data.template, variables, data.variable_schema),
    variables,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
