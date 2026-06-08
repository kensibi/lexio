interface LexioClientOptions {
    apiKey?: string;
    baseUrl?: string;
    /** Enable in-memory prompt template caching (default: true) */
    cache?: boolean;
    /** Cache TTL in milliseconds (default: 60_000) */
    cacheTtlMs?: number;
}
interface PromptResponse {
    promptId: string;
    slug: string;
    versionId: string;
    versionNumber: number;
    label: string;
    /** Interpolated prompt text, ready to send to an LLM */
    text: string;
    variables: Record<string, string>;
}
interface SubmitComparisonOptions {
    /** ID of a stored prompt version. Either this or rawPromptText is required. */
    promptVersionId?: string;
    /** Raw prompt text without a stored version. Either this or promptVersionId is required. */
    rawPromptText?: string;
    /** Variable values to inject into the prompt template */
    variableValues?: Record<string, string>;
    /** Model IDs to run against (e.g. ["claude-sonnet-4-6", "gpt-4o"]) */
    modelIds: string[];
}
interface ComparisonResponse {
    comparisonId: string;
    status: 'pending';
}
interface PromptSummary {
    promptId: string;
    slug: string;
    name: string;
    description: string | null;
    tags: string[];
    createdAt: string;
}
interface ListPromptsOptions {
    tags?: string[];
    limit?: number;
    offset?: number;
}
interface ComparisonResultSummary {
    modelId: string;
    outputText: string | null;
    compositeScore: number | null;
    latencyMs: number | null;
    costUsd: number | null;
}
interface ComparisonSummary {
    comparisonId: string;
    promptVersionId: string | null;
    status: string;
    modelIds: string[];
    createdAt: string;
    completedAt: string | null;
    results: ComparisonResultSummary[];
}
interface ListComparisonsOptions {
    promptSlug?: string;
    limit?: number;
}
interface QuotaStatus {
    plan: string;
    tokensUsedThisMonth: number;
    monthlyTokenLimit: number;
    tokensRemaining: number;
    requestsRemainingThisMinute: number;
    requestLimitPerMinute: number;
    resetAt: string;
}

declare class LexioClient {
    private readonly apiKey;
    private readonly baseUrl;
    private readonly promptCache;
    private readonly cacheTtlMs;
    constructor(options?: LexioClientOptions);
    private doFetch;
    private fetchWithRetry;
    private getCached;
    private setCached;
    /**
     * Fetch the active stable version of a prompt and interpolate the provided
     * variables into the template. The raw template is cached locally (TTL: 60s
     * by default) to minimise network round-trips in high-throughput apps.
     */
    getPrompt(slug: string, variables?: Record<string, string>, label?: string): Promise<PromptResponse>;
    /**
     * Submit an A/B evaluation job asynchronously. Returns a tracking ID that
     * can be used to query results once the job is complete.
     */
    submitComparison(options: SubmitComparisonOptions): Promise<ComparisonResponse>;
    /** List stable prompts available to the authenticated API key. */
    listPrompts(options?: ListPromptsOptions): Promise<PromptSummary[]>;
    /** List recent comparisons and their results for observability. */
    listComparisons(options?: ListComparisonsOptions): Promise<ComparisonSummary[]>;
    /** Check your organisation's current token usage and API rate limit status. */
    getQuotaStatus(): Promise<QuotaStatus>;
}

declare class LexioError extends Error {
    constructor(message: string);
}
declare class LexioAuthenticationError extends LexioError {
    readonly statusCode = 401;
    constructor(message?: string);
}
declare class LexioRateLimitError extends LexioError {
    readonly statusCode = 429;
    readonly retryAfterMs?: number;
    constructor(message?: string, retryAfterMs?: number);
}
declare class LexioPromptNotFoundError extends LexioError {
    readonly statusCode = 404;
    readonly slug: string;
    constructor(slug: string);
}
declare class LexioVariableInterpolationError extends LexioError {
    readonly missingVariables: string[];
    constructor(missingVariables: string[]);
}
declare class LexioNetworkError extends LexioError {
    readonly cause?: Error;
    constructor(message: string, cause?: Error);
}

export { type ComparisonResponse, type ComparisonResultSummary, type ComparisonSummary, LexioAuthenticationError, LexioClient, type LexioClientOptions, LexioError, LexioNetworkError, LexioPromptNotFoundError, LexioRateLimitError, LexioVariableInterpolationError, type ListComparisonsOptions, type ListPromptsOptions, type PromptResponse, type PromptSummary, type QuotaStatus, type SubmitComparisonOptions };
