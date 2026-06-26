export interface LexioClientOptions {
  apiKey?: string;
  baseUrl?: string;
  /** Enable in-memory prompt template caching (default: true) */
  cache?: boolean;
  /** Cache TTL in milliseconds (default: 60_000) */
  cacheTtlMs?: number;
}

export interface VariableDefinition {
  type: 'string' | 'number' | 'boolean';
  required: boolean;
  default_value?: string | null;
}

/** Raw shape returned by the sdk-fetch-prompt endpoint */
export interface RawPromptData {
  prompt_id: string;
  slug: string;
  version_id: string;
  version_number: number;
  label: string;
  template: string;
  variable_schema: Record<string, VariableDefinition> | null;
}

export interface PromptResponse {
  promptId: string;
  slug: string;
  versionId: string;
  versionNumber: number;
  label: string;
  /** Interpolated prompt text, ready to send to an LLM */
  text: string;
  variables: Record<string, string>;
}

export interface SubmitComparisonOptions {
  /** ID of a stored prompt version. Either this or rawPromptText is required. */
  promptVersionId?: string;
  /** Raw prompt text without a stored version. Either this or promptVersionId is required. */
  rawPromptText?: string;
  /** Variable values to inject into the prompt template */
  variableValues?: Record<string, string>;
  /** Model IDs to run against (e.g. ["claude-sonnet-4-6", "gpt-4o"]) */
  modelIds: string[];
}

export interface ComparisonResponse {
  comparisonId: string;
  status: 'pending';
}

export interface PromptSummary {
  promptId: string;
  slug: string;
  name: string;
  description: string | null;
  tags: string[];
  createdAt: string;
}

export interface ListPromptsOptions {
  tags?: string[];
  page?: number;
  pageSize?: number;
}

export interface ComparisonResultSummary {
  modelId: string;
  outputText: string | null;
  compositeScore: number | null;
  latencyMs: number | null;
  costUsd: number | null;
}

export interface ComparisonSummary {
  comparisonId: string;
  promptVersionId: string | null;
  status: string;
  modelIds: string[];
  createdAt: string;
  completedAt: string | null;
  results: ComparisonResultSummary[];
}

export interface ListComparisonsOptions {
  promptSlug?: string;
  page?: number;
  pageSize?: number;
}

// Prompt management
export interface CreatePromptOptions {
  slug: string;
  name: string;
  description?: string;
  tags?: string[];
}

export interface UpdatePromptOptions {
  name?: string;
  description?: string;
  tags?: string[];
}

export interface CreateVersionOptions {
  template: string;
  label?: string;
  variableSchema?: Record<string, { type: string; required?: boolean; default_value?: string | null }>;
}

export interface UpdateVersionOptions {
  label: string;
}

export interface VersionSummary {
  versionId: string;
  versionNumber: number;
  label: string;
  isStable: boolean;
  createdAt: string;
}

// Analytics
export interface InvocationRecord {
  id: string;
  slug: string | null;
  label: string | null;
  latencyMs: number | null;
  statusCode: number;
  createdAt: string;
}

export interface ListInvocationsOptions {
  page?: number;
  pageSize?: number;
  slug?: string;
  from?: string;
  to?: string;
}

export interface InvocationsPage {
  data: InvocationRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface QuotaStatus {
  plan: string;
  tokensUsedThisMonth: number;
  monthlyTokenLimit: number;
  tokensRemaining: number;
  requestsRemainingThisMinute: number | null;
  requestLimitPerMinute: number | null;
  resetAt: string | null;
}
