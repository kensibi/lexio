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
