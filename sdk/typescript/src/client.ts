import { PromptCache } from './cache.js';
import {
  LexioAuthenticationError,
  LexioConflictError,
  LexioEntitlementError,
  LexioNetworkError,
  LexioPromptNotFoundError,
  LexioQuotaExceededError,
  LexioRateLimitError,
} from './errors.js';
import { withRetry, retryAfterFromHeaders } from './retry.js';
import type {
  ComparisonResponse,
  EvalCriterion,
  EntitlementStatus,
  GetPromptOptions,
  LexioClientOptions,
  ListPromptsOptions,
  PaginatedList,
  PromoteOptions,
  PromotionEvent,
  PromotionResult,
  PromptMetadata,
  PromptResult,
  RollbackOptions,
  RunTestsConfig,
  TestRunResult,
  WaitForResultOptions,
} from './types.js';

const DEFAULT_BASE_URL = 'https://api.lexio.studio';
const DEFAULT_CACHE_MAX_AGE = 300;
const DEFAULT_ENTITLEMENT_TTL_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 30_000;

export class LexioClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly cache: PromptCache | null;
  private readonly entitlementTtlMs: number;
  private readonly byokKeys: Record<string, string>;

  private cachedEntitlement: EntitlementStatus | null = null;
  private entitlementCachedAt = 0;
  private pendingRequests = new Map<string, Promise<any>>();

  constructor(options: LexioClientOptions = {}) {
    const key = options.apiKey ?? (typeof process !== 'undefined' ? process.env.LEXIO_API_KEY : undefined);
    if (!key) throw new Error('LEXIO_API_KEY is required. Pass apiKey or set the LEXIO_API_KEY env var.');
    this.apiKey = key;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.cache = options.cache ? new PromptCache(options.cacheMaxAge ?? DEFAULT_CACHE_MAX_AGE) : null;
    this.entitlementTtlMs = options.entitlementTtlMs ?? DEFAULT_ENTITLEMENT_TTL_MS;
    this.byokKeys = options.byokKeys ?? {};
  }

  // ── HTTP core ────────────────────────────────────────────────────────────

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    params?: Record<string, string>,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const requestKey = `${method}:${path}:${JSON.stringify(body)}:${JSON.stringify(params)}:${JSON.stringify(extraHeaders)}`;
    const pending = this.pendingRequests.get(requestKey);
    if (pending) return pending;

    const promise = withRetry(async () => {
      const url = new URL(`${this.baseUrl}${path}`);
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          if (v !== undefined && v !== null) url.searchParams.set(k, v);
        }
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      let res: Response;
      try {
        res = await fetch(url.toString(), {
          method,
          headers: {
            'x-api-key': this.apiKey,
            'Content-Type': 'application/json',
            'X-Lexio-SDK-Version': '1.1.0',
            ...extraHeaders,
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          throw new LexioNetworkError(`Request timed out after ${this.timeoutMs}ms`);
        }
        throw new LexioNetworkError((err as Error).message);
      } finally {
        clearTimeout(timer);
      }

      if (res.status === 401) throw new LexioAuthenticationError();
      if (res.status === 402) {
        const data = await res.json().catch(() => ({}));
        throw new LexioQuotaExceededError(data.error ?? 'Quota exceeded', data);
      }
      if (res.status === 403) {
        const data = await res.json().catch(() => ({}));
        throw new LexioEntitlementError(data.error ?? 'Forbidden');
      }
      if (res.status === 409) {
        const data = await res.json().catch(() => ({}));
        throw new LexioConflictError(data.error ?? 'conflict', data.current_version ?? undefined);
      }
      if (res.status === 404) throw new LexioPromptNotFoundError(path);
      if (res.status === 429) {
        const retryAfterMs = retryAfterFromHeaders(res.headers);
        throw new LexioRateLimitError(retryAfterMs);
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Lexio API error ${res.status}: ${text}`);
      }

      return res.json() as Promise<T>;
    }).finally(() => {
      this.pendingRequests.delete(requestKey);
    });

    this.pendingRequests.set(requestKey, promise);
    return promise;
  }

  // ── Public methods ───────────────────────────────────────────────────────

  async checkEntitlement(force = false): Promise<EntitlementStatus> {
    if (
      !force &&
      this.cachedEntitlement &&
      Date.now() - this.entitlementCachedAt < this.entitlementTtlMs
    ) {
      return this.cachedEntitlement;
    }

    const raw = await this.request<{
      plan: string;
      used_tokens: number;
      limit_tokens: number;
      remaining_tokens: number;
      org_id?: string;
      byok_enabled?: boolean;
      concurrent_comparisons_allowed?: number;
      reset_at?: string;
    }>('GET', '/sdk/quotas');

    const result: EntitlementStatus = {
      plan: raw.plan,
      usedTokens: raw.used_tokens ?? 0,
      limitTokens: raw.limit_tokens ?? 0,
      remainingTokens: raw.remaining_tokens ?? 0,
      orgId: raw.org_id,
      byokEnabled: raw.byok_enabled ?? false,
      concurrentComparisonsAllowed: raw.concurrent_comparisons_allowed,
      resetAt: raw.reset_at,
    };

    this.cachedEntitlement = result;
    this.entitlementCachedAt = Date.now();
    return result;
  }

  invalidateEntitlement(): void {
    this.cachedEntitlement = null;
    this.entitlementCachedAt = 0;
  }

  async getPrompt(slug: string, options: GetPromptOptions = {}): Promise<PromptResult> {
    const { variables, tag, version } = options;

    if (this.cache) {
      const cached = this.cache.get(slug, tag, version);
      if (cached) {
        if (cached.isStale) {
          // SWR: Trigger background revalidation
          this.fetchAndCachePrompt(slug, options).catch(() => {});
        }
        return this.interpolatePrompt(cached.value, variables);
      }
    }

    const raw = await this.fetchAndCachePrompt(slug, options);
    return this.interpolatePrompt(raw, variables);
  }

  private async fetchAndCachePrompt(slug: string, options: GetPromptOptions): Promise<PromptResult> {
    const { tag, version } = options;
    const params: Record<string, string> = { slug };
    if (tag) params.tag = tag;
    if (version !== undefined) params.version = String(version);

    const raw = await this.request<{
      slug: string;
      version_number: number;
      label: string | null;
      template: string;
      variable_schema: Record<string, { required?: boolean }> | null;
      system_prompt?: string | null;
    }>('GET', '/sdk/prompts', undefined, params);

    const result: PromptResult = {
      slug: raw.slug,
      version: raw.version_number,
      tag: raw.label,
      text: raw.template ?? '',
      modelHints: [],
      cachedAt: null,
      _variablesSchema: raw.variable_schema ?? {},
    };

    if (this.cache) {
      this.cache.set(slug, raw.label, raw.version_number, result);
    }

    return result;
  }

  private async interpolatePrompt(prompt: PromptResult & { _variablesSchema?: any }, variables?: Record<string, string>): Promise<PromptResult> {
    // Validate required variables
    const required = Object.entries(prompt._variablesSchema ?? {})
      .filter(([, v]: [any, any]) => v?.required)
      .map(([k]) => k);
    const missing = required.filter((k) => !(variables ?? {})[k]);
    if (missing.length > 0) {
      const { LexioVariableInterpolationError } = await import('./errors.js');
      throw new LexioVariableInterpolationError(missing);
    }

    // Interpolate
    let text = prompt.text;
    for (const [k, v] of Object.entries(variables ?? {})) {
      text = text.replaceAll(`{{${k}}}`, v);
    }

    return { ...prompt, text };
  }

  async runTests(config: RunTestsConfig): Promise<TestRunResult> {
    const mergedByokKeys = { ...this.byokKeys, ...(config.byokKeys ?? {}) };
    const body = {
      prompts: config.prompts.map((p) => ({
        slug: p.slug,
        prompt_version_id: p.promptVersionId,
        tag: p.tag,
        version: p.version,
        variables: p.variables,
      })),
      models: config.models,
      evaluator: config.evaluator ?? false,
      reference_answer: config.referenceAnswer,
      async: config.async ?? false,
      idempotency_key: config.idempotencyKey,
      max_estimated_cost_usd: config.maxEstimatedCostUsd,
      ...(Object.keys(mergedByokKeys).length > 0 ? { byok_keys: mergedByokKeys } : {}),
    };

    const raw = await this.request<{
      run_id: string;
      status: string;
      results?: Array<{
        prompt_slug: string | null;
        prompt_version_id: string;
        prompt_tag: string | null;
        model_id: string;
        output: string;
        input_tokens: number;
        output_tokens: number;
        total_tokens: number;
        estimated_cost_usd: number;
        latency_ms: number;
        evaluator_score: { composite_score: number; component_scores: Record<string, number> } | null;
        error_message: string | null;
        invocation_source: string;
      }>;
    }>('POST', '/sdk/tests', body);

    return {
      runId: raw.run_id,
      status: raw.status as TestRunResult['status'],
      results: (raw.results ?? []).map((r) => ({
        promptSlug: r.prompt_slug,
        promptVersionId: r.prompt_version_id,
        promptTag: r.prompt_tag,
        modelId: r.model_id,
        output: r.output,
        inputTokens: r.input_tokens,
        outputTokens: r.output_tokens,
        totalTokens: r.total_tokens,
        estimatedCostUsd: r.estimated_cost_usd,
        latencyMs: r.latency_ms,
        evaluatorScore: r.evaluator_score
          ? { compositeScore: r.evaluator_score.composite_score, componentScores: r.evaluator_score.component_scores }
          : null,
        errorMessage: r.error_message,
        invocationSource: r.invocation_source as 'platform' | 'byok',
      })),
    };
  }

  async getResult(runId: string): Promise<TestRunResult> {
    const raw = await this.request<{
      run_id: string;
      status: string;
      results: Array<{
        model_id: string;
        output: string;
        input_tokens: number;
        output_tokens: number;
        total_tokens: number;
        estimated_cost_usd: number;
        latency_ms: number;
        evaluator_score: { composite_score: number; component_scores: Record<string, number> } | null;
        error_message: string | null;
        invocation_source: string;
      }>;
    }>('GET', `/sdk/tests/${runId}`);

    return {
      runId: raw.run_id,
      status: raw.status as TestRunResult['status'],
      results: (raw.results ?? []).map((r) => ({
        promptSlug: null,
        promptVersionId: '',
        promptTag: null,
        modelId: r.model_id,
        output: r.output,
        inputTokens: r.input_tokens,
        outputTokens: r.output_tokens,
        totalTokens: r.total_tokens,
        estimatedCostUsd: r.estimated_cost_usd,
        latencyMs: r.latency_ms,
        evaluatorScore: r.evaluator_score
          ? { compositeScore: r.evaluator_score.composite_score, componentScores: r.evaluator_score.component_scores }
          : null,
        errorMessage: r.error_message,
        invocationSource: r.invocation_source as 'platform' | 'byok',
      })),
    };
  }

  async waitForResult(runId: string, options: WaitForResultOptions = {}): Promise<TestRunResult> {
    const pollIntervalMs = options.pollIntervalMs ?? 2000;
    const timeoutMs = options.timeoutMs ?? 120_000;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const result = await this.getResult(runId);
      if (result.status === 'complete' || result.status === 'failed') return result;
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }

    throw new Error(`waitForResult timed out after ${timeoutMs}ms for run ${runId}`);
  }

  async submitComparison(
    promptVersionId: string,
    variableValues: Record<string, string>,
    modelIds: string[],
    evalCriteria?: EvalCriterion[],
  ): Promise<ComparisonResponse> {
    const body: Record<string, unknown> = {
      prompt_version_id: promptVersionId,
      variables: variableValues,
      model_ids: modelIds,
    };
    if (evalCriteria !== undefined) body.eval_criteria = evalCriteria;
    const raw = await this.request<{ comparison_id: string; status: string }>('POST', '/sdk/comparisons', body);
    return { comparisonId: raw.comparison_id, status: raw.status };
  }

  async listPrompts(options: ListPromptsOptions = {}): Promise<PaginatedList<PromptMetadata>> {
    const params: Record<string, string> = {};
    if (options.tags?.length) params.tags = options.tags.join(',');
    if (options.page !== undefined) params.page = String(options.page);
    if (options.pageSize !== undefined) params.page_size = String(options.pageSize);

    const raw = await this.request<{
      data: Array<{
        slug: string;
        name?: string;
        description?: string;
        latest_version: { version_number: number } | null;
        tags: string[];
        created_at: string;
      }>;
      total: number;
      page: number;
      page_size: number;
    }>('GET', '/sdk/prompts', undefined, params);

    return {
      data: (raw.data ?? []).map((p) => ({
        slug: p.slug,
        latestVersion: p.latest_version?.version_number ?? 0,
        tags: p.tags ?? [],
        createdAt: p.created_at,
        updatedAt: p.created_at,
      })),
      total: raw.total ?? 0,
      page: raw.page ?? 1,
      pageSize: raw.page_size ?? 20,
    };
  }

  async listComparisons(promptSlug?: string, limit = 20): Promise<unknown[]> {
    const params: Record<string, string> = { limit: String(limit) };
    if (promptSlug) params.prompt_slug = promptSlug;
    const raw = await this.request<{ data: unknown[] }>('GET', '/sdk/comparisons', undefined, params);
    return raw.data ?? [];
  }

  async getQuotaStatus(): Promise<EntitlementStatus> {
    return this.checkEntitlement(true);
  }

  // ── Promotion (needs an API key with the `promote` scope) ───────────────

  /**
   * Make `options.version` the live version of a prompt.
   *
   * Safe to retry: an idempotency key is generated per call (or pass your own) and reused
   * by the SDK's own retries, so a repeated call never promotes twice. Pass
   * `expectCurrentVersion` from your pipeline to refuse the change if someone else
   * changed what is live in the meantime (throws LexioConflictError).
   */
  async promote(slug: string, options: PromoteOptions): Promise<PromotionResult> {
    const body: Record<string, unknown> = { version_number: options.version, dry_run: options.dryRun ?? false };
    if (options.expectCurrentVersion !== undefined) body.expected_current_version = options.expectCurrentVersion;
    const raw = await this.request<RawPromotion>(
      'POST', `/sdk/prompts/${encodeURIComponent(slug)}/promote`, body, undefined,
      { 'Idempotency-Key': options.idempotencyKey ?? newIdempotencyKey() },
    );
    return toPromotionResult(raw);
  }

  /**
   * Go back to the previous live version (or `options.toVersion`). Throws LexioConflictError
   * with code `no_rollback_target` when there is nothing to roll back to automatically.
   */
  async rollback(slug: string, options: RollbackOptions = {}): Promise<PromotionResult> {
    const body: Record<string, unknown> = { dry_run: options.dryRun ?? false };
    if (options.toVersion !== undefined) body.to_version = options.toVersion;
    if (options.expectCurrentVersion !== undefined) body.expected_current_version = options.expectCurrentVersion;
    const raw = await this.request<RawPromotion>(
      'POST', `/sdk/prompts/${encodeURIComponent(slug)}/rollback`, body, undefined,
      { 'Idempotency-Key': options.idempotencyKey ?? newIdempotencyKey() },
    );
    return toPromotionResult(raw);
  }

  /** Who changed what is live, newest first. */
  async listPromotions(slug: string, options: { limit?: number } = {}): Promise<PromotionEvent[]> {
    const params: Record<string, string> = {};
    if (options.limit !== undefined) params.limit = String(options.limit);
    const raw = await this.request<{ data: RawPromotionEvent[] }>(
      'GET', `/sdk/prompts/${encodeURIComponent(slug)}/promotions`, undefined, params,
    );
    return (raw.data ?? []).map((e) => ({
      id: e.id,
      kind: e.kind,
      fromVersion: e.from_version_number ?? null,
      toVersion: e.to_version_number,
      actorType: e.actor_type,
      actorId: e.actor_id ?? null,
      apiKeyId: e.api_key_id ?? null,
      requestId: e.request_id ?? null,
      createdAt: e.created_at,
    }));
  }
}

// ── Promotion helpers ──────────────────────────────────────────────────────

interface RawVersionRef { id: string; version_number: number }

interface RawPromotion {
  prompt_id: string;
  slug: string;
  action: 'promote' | 'rollback';
  changed: boolean;
  already_live: boolean;
  dry_run: boolean;
  from: RawVersionRef | null;
  to: RawVersionRef;
  event_id: string | null;
  request_id: string | null;
}

interface RawPromotionEvent {
  id: string;
  kind: 'promote' | 'rollback';
  from_version_number: number | null;
  to_version_number: number;
  actor_type: 'user' | 'api_key';
  actor_id: string | null;
  api_key_id: string | null;
  request_id: string | null;
  created_at: string;
}

function toPromotionResult(raw: RawPromotion): PromotionResult {
  return {
    promptId: raw.prompt_id,
    slug: raw.slug,
    action: raw.action,
    changed: raw.changed,
    alreadyLive: raw.already_live,
    dryRun: raw.dry_run,
    from: raw.from ? { id: raw.from.id, versionNumber: raw.from.version_number } : null,
    to: { id: raw.to.id, versionNumber: raw.to.version_number },
    eventId: raw.event_id ?? null,
    requestId: raw.request_id ?? null,
  };
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}
