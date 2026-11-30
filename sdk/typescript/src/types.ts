export interface LexioClientOptions {
  apiKey?: string;
  baseUrl?: string;
  cache?: boolean;
  cacheMaxAge?: number;
  entitlementTtlMs?: number;
  timeoutMs?: number;
  byokKeys?: Record<string, string>;
}

export interface EntitlementStatus {
  plan: string;
  usedTokens: number;
  limitTokens: number;
  remainingTokens: number;
  orgId?: string;
  byokEnabled?: boolean;
  concurrentComparisonsAllowed?: number;
  resetAt?: string;
}

export interface PromptResult {
  slug: string;
  version: number;
  tag: string | null;
  text: string;
  modelHints: string[];
  cachedAt: string | null;
  _variablesSchema?: Record<string, { required?: boolean }>;
}

export interface GetPromptOptions {
  variables?: Record<string, string>;
  version?: number;
  tag?: string;
}

export interface PromptEntry {
  slug?: string;
  promptVersionId?: string;
  tag?: string;
  version?: number;
  variables?: Record<string, string>;
}

export interface EvaluatorScore {
  compositeScore: number;
  componentScores: Record<string, number>;
}

export interface TestResult {
  promptSlug: string | null;
  promptVersionId: string;
  promptTag: string | null;
  modelId: string;
  output: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  evaluatorScore: EvaluatorScore | null;
  errorMessage: string | null;
  invocationSource: 'platform' | 'byok';
}

export interface TestRunResult {
  runId: string;
  status: 'complete' | 'queued' | 'running' | 'failed';
  results: TestResult[];
}

export interface RunTestsConfig {
  prompts: PromptEntry[];
  models: string[];
  evaluator?: boolean;
  referenceAnswer?: string;
  async?: boolean;
  idempotencyKey?: string;
  maxEstimatedCostUsd?: number;
  byokKeys?: Record<string, string>;
}

export interface WaitForResultOptions {
  pollIntervalMs?: number;
  timeoutMs?: number;
}

export interface EvalCriterion {
  name: string;
  description?: string | null;
  weight?: number;
}

export interface ComparisonResponse {
  comparisonId: string;
  status: string;
}

export interface PromptMetadata {
  slug: string;
  latestVersion: number;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedList<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ListPromptsOptions {
  tags?: string[];
  page?: number;
  pageSize?: number;
}

// ── Promotion ──────────────────────────────────────────────────────────────

export interface VersionRef {
  id: string;
  versionNumber: number;
}

export interface PromotionResult {
  promptId: string;
  slug: string;
  action: 'promote' | 'rollback';
  /** false for a dry run or when the version was already live. */
  changed: boolean;
  alreadyLive: boolean;
  dryRun: boolean;
  /** The version that was live before (null for a first promotion). */
  from: VersionRef | null;
  to: VersionRef;
  eventId: string | null;
  /** Use it with GET /sdk/trace/{requestId} to see everything this call did. */
  requestId: string | null;
}

export interface PromoteOptions {
  /** Version number to make live. */
  version: number;
  /** Only act if this version is live right now; otherwise LexioConflictError. */
  expectCurrentVersion?: number;
  dryRun?: boolean;
  /** Retries with the same key replay the first result. A key is generated when omitted. */
  idempotencyKey?: string;
}

export interface RollbackOptions {
  /** Version number to go back to. Default: the version that was live before the last promotion. */
  toVersion?: number;
  expectCurrentVersion?: number;
  dryRun?: boolean;
  idempotencyKey?: string;
}

export interface PromotionEvent {
  id: string;
  kind: 'promote' | 'rollback';
  fromVersion: number | null;
  toVersion: number;
  actorType: 'user' | 'api_key';
  actorId: string | null;
  apiKeyId: string | null;
  requestId: string | null;
  createdAt: string;
}
