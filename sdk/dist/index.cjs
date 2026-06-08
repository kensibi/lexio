"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.ts
var index_exports = {};
__export(index_exports, {
  LexioAuthenticationError: () => LexioAuthenticationError,
  LexioClient: () => LexioClient,
  LexioError: () => LexioError,
  LexioNetworkError: () => LexioNetworkError,
  LexioPromptNotFoundError: () => LexioPromptNotFoundError,
  LexioRateLimitError: () => LexioRateLimitError,
  LexioVariableInterpolationError: () => LexioVariableInterpolationError
});
module.exports = __toCommonJS(index_exports);

// src/errors.ts
var LexioError = class extends Error {
  constructor(message) {
    super(message);
    this.name = this.constructor.name;
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }
  }
};
var LexioAuthenticationError = class extends LexioError {
  constructor(message = "Authentication failed. Verify your API key is correct and has the required scopes.") {
    super(message);
    this.statusCode = 401;
  }
};
var LexioRateLimitError = class extends LexioError {
  constructor(message = "Rate limit exceeded after all retries.", retryAfterMs) {
    super(message);
    this.statusCode = 429;
    this.retryAfterMs = retryAfterMs;
  }
};
var LexioPromptNotFoundError = class extends LexioError {
  constructor(slug) {
    super(
      `Prompt not found: "${slug}". Check that the slug is correct and the prompt has a stable version.`
    );
    this.statusCode = 404;
    this.slug = slug;
  }
};
var LexioVariableInterpolationError = class extends LexioError {
  constructor(missingVariables) {
    super(`Missing required prompt variables: ${missingVariables.join(", ")}`);
    this.missingVariables = missingVariables;
  }
};
var LexioNetworkError = class extends LexioError {
  constructor(message, cause) {
    super(message);
    this.cause = cause;
  }
};

// src/interpolate.ts
var TEMPLATE_RE = /\{\{(\w+)\}\}/g;
function interpolate(template, variables, schema) {
  if (schema) {
    const missing = Object.entries(schema).filter(([name, def]) => def.required && !(name in variables) && !def.default_value).map(([name]) => name);
    if (missing.length > 0) {
      throw new LexioVariableInterpolationError(missing);
    }
  }
  return template.replace(TEMPLATE_RE, (_, key) => {
    if (key in variables) return variables[key];
    const defaultVal = schema?.[key]?.default_value;
    if (defaultVal != null) return defaultVal;
    return `{{${key}}}`;
  });
}

// src/client.ts
var DEFAULT_BASE_URL = "https://api.lexio.dev/functions/v1";
var RETRY_DELAYS_MS = [250, 500, 1e3];
var LexioClient = class {
  constructor(options = {}) {
    const key = options.apiKey ?? (typeof process !== "undefined" ? process.env["LEXIO_API_KEY"] : void 0);
    if (!key) {
      throw new LexioAuthenticationError(
        "No API key provided. Pass { apiKey } to LexioClient or set the LEXIO_API_KEY environment variable."
      );
    }
    this.apiKey = key;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.promptCache = options.cache !== false ? /* @__PURE__ */ new Map() : null;
    this.cacheTtlMs = options.cacheTtlMs ?? 6e4;
  }
  async doFetch(path, init) {
    try {
      return await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          ...init?.headers ?? {}
        }
      });
    } catch (err) {
      throw new LexioNetworkError(
        `Network request failed: ${err.message}`,
        err
      );
    }
  }
  async fetchWithRetry(path, init) {
    let res = await this.doFetch(path, init);
    for (const delay of RETRY_DELAYS_MS) {
      if (res.status !== 429) return res;
      const retryAfterSec = res.headers.get("Retry-After");
      const waitMs = retryAfterSec != null ? Math.max(parseInt(retryAfterSec, 10) * 1e3, delay) : delay;
      await sleep(waitMs);
      res = await this.doFetch(path, init);
    }
    if (res.status === 429) {
      const retryAfterSec = res.headers.get("Retry-After");
      throw new LexioRateLimitError(
        "Rate limit exceeded after 3 retries.",
        retryAfterSec != null ? parseInt(retryAfterSec, 10) * 1e3 : void 0
      );
    }
    return res;
  }
  getCached(key) {
    if (!this.promptCache) return null;
    const entry = this.promptCache.get(key);
    if (!entry || entry.expiresAt <= Date.now()) {
      this.promptCache.delete(key);
      return null;
    }
    return entry.data;
  }
  setCached(key, data) {
    if (!this.promptCache) return;
    this.promptCache.set(key, { data, expiresAt: Date.now() + this.cacheTtlMs });
  }
  /**
   * Fetch the active stable version of a prompt and interpolate the provided
   * variables into the template. The raw template is cached locally (TTL: 60s
   * by default) to minimise network round-trips in high-throughput apps.
   */
  async getPrompt(slug, variables = {}, label = "stable") {
    const cacheKey = `${slug}:${label}`;
    const cached = this.getCached(cacheKey);
    if (cached) {
      return buildPromptResponse(cached, variables);
    }
    const res = await this.fetchWithRetry(
      `/sdk-fetch-prompt?slug=${encodeURIComponent(slug)}&label=${encodeURIComponent(label)}`
    );
    if (res.status === 401) throw new LexioAuthenticationError();
    if (res.status === 404) throw new LexioPromptNotFoundError(slug);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new LexioNetworkError(
        `Unexpected API error (${res.status}): ${body.error ?? res.statusText}`
      );
    }
    const data = await res.json();
    this.setCached(cacheKey, data);
    return buildPromptResponse(data, variables);
  }
  /**
   * Submit an A/B evaluation job asynchronously. Returns a tracking ID that
   * can be used to query results once the job is complete.
   */
  async submitComparison(options) {
    if (!options.promptVersionId && !options.rawPromptText) {
      throw new Error("Either promptVersionId or rawPromptText is required.");
    }
    const res = await this.fetchWithRetry("/submit-comparison", {
      method: "POST",
      body: JSON.stringify({
        prompt_version_id: options.promptVersionId ?? null,
        raw_prompt_text: options.rawPromptText ?? null,
        variable_values: options.variableValues ?? {},
        model_ids: options.modelIds
      })
    });
    if (res.status === 401) throw new LexioAuthenticationError();
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new LexioNetworkError(
        `Unexpected API error (${res.status}): ${body.error ?? res.statusText}`
      );
    }
    const data = await res.json();
    return { comparisonId: data.comparison_id, status: "pending" };
  }
  /** List stable prompts available to the authenticated API key. */
  async listPrompts(options = {}) {
    const params = new URLSearchParams();
    options.tags?.forEach((t) => params.append("tags", t));
    if (options.limit != null) params.set("limit", String(options.limit));
    if (options.offset != null) params.set("offset", String(options.offset));
    const query = params.toString();
    const res = await this.fetchWithRetry(`/sdk-list-prompts${query ? `?${query}` : ""}`);
    if (res.status === 401) throw new LexioAuthenticationError();
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new LexioNetworkError(
        `Unexpected API error (${res.status}): ${body.error ?? res.statusText}`
      );
    }
    const data = await res.json();
    return data.prompts.map((p) => ({
      promptId: p.id,
      slug: p.slug,
      name: p.name,
      description: p.description,
      tags: p.tags,
      createdAt: p.created_at
    }));
  }
  /** List recent comparisons and their results for observability. */
  async listComparisons(options = {}) {
    const params = new URLSearchParams();
    if (options.promptSlug) params.set("prompt_slug", options.promptSlug);
    if (options.limit != null) params.set("limit", String(options.limit));
    const query = params.toString();
    const res = await this.fetchWithRetry(`/sdk-list-comparisons${query ? `?${query}` : ""}`);
    if (res.status === 401) throw new LexioAuthenticationError();
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new LexioNetworkError(
        `Unexpected API error (${res.status}): ${body.error ?? res.statusText}`
      );
    }
    const data = await res.json();
    return data.comparisons.map((c) => ({
      comparisonId: c.id,
      promptVersionId: c.prompt_version_id,
      status: c.status,
      modelIds: c.model_ids,
      createdAt: c.created_at,
      completedAt: c.completed_at,
      results: (c.comparison_results ?? []).map((r) => ({
        modelId: r.model_id,
        outputText: r.output_text,
        compositeScore: r.composite_score,
        latencyMs: r.latency_ms,
        costUsd: r.cost_usd
      }))
    }));
  }
  /** Check your organisation's current token usage and API rate limit status. */
  async getQuotaStatus() {
    const res = await this.fetchWithRetry("/check-quotas");
    if (res.status === 401) throw new LexioAuthenticationError();
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new LexioNetworkError(
        `Unexpected API error (${res.status}): ${body.error ?? res.statusText}`
      );
    }
    const data = await res.json();
    return {
      plan: data.plan,
      tokensUsedThisMonth: data.tokens_used_this_month,
      monthlyTokenLimit: data.monthly_token_limit,
      tokensRemaining: data.tokens_remaining,
      requestsRemainingThisMinute: data.requests_remaining_this_minute,
      requestLimitPerMinute: data.request_limit_per_minute,
      resetAt: data.reset_at
    };
  }
};
function buildPromptResponse(data, variables) {
  return {
    promptId: data.prompt_id,
    slug: data.slug,
    versionId: data.version_id,
    versionNumber: data.version_number,
    label: data.label,
    text: interpolate(data.template, variables, data.variable_schema),
    variables
  };
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  LexioAuthenticationError,
  LexioClient,
  LexioError,
  LexioNetworkError,
  LexioPromptNotFoundError,
  LexioRateLimitError,
  LexioVariableInterpolationError
});
//# sourceMappingURL=index.cjs.map