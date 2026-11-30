export type Plan = "free" | "pro" | "team" | "enterprise";

export interface DailyUsage {
  date: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
}
export type Role = "owner" | "admin" | "member" | "viewer";
export type ComparisonStatus = "pending" | "running" | "complete" | "failed";
export type PromptStatus = "stable" | "draft" | "archived";

export interface Organisation {
  id: string;
  name: string;
  slug: string;
  plan: Plan;
  monthly_token_limit: number;
  token_overage_hard_cap: boolean;
  platform_invocations_per_month: number;
  platform_invocation_hard_cap: boolean;
}

export interface User {
  id: string;
  email: string;
  display_name: string | null;
  role: Role;
  organisation_id: string;
}

export interface Prompt {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  tags: string[];
  is_public: boolean;
  status: PromptStatus;  // computed in view from prompt_versions.is_stable
  version_count: number; // computed in view
  created_at: string;
  updated_at: string;
}

export interface PromptVersion {
  id: string;
  prompt_id: string;
  version_number: number;
  label: PromptStatus;
  is_stable: boolean;
  system_prompt: string | null;
  user_prompt_template?: string | null;
  variables: Record<string, unknown>;  // jsonb — key is variable name
  model_hint: string | null;
  temperature: number | null;
  max_tokens: number | null;
  change_note: string | null;
  created_at: string;
}

export interface VariableDefinition {
  name: string;
  type: "string" | "number" | "boolean";
  required: boolean;
  default_value: string | null;
}

export interface Comparison {
  id: string;
  status: ComparisonStatus;
  model_ids: string[];      // DB column name
  eval_criteria: unknown[];
  prompt_version_id: string | null;
  raw_prompt_text: string | null;
  variable_values: Record<string, unknown>;
  created_at: string;
  completed_at: string | null;
  duration_ms: number | null; // computed in view
}

export interface ComparisonResult {
  id: string;
  comparison_id: string;
  model_id: string;
  invocation_source: "platform" | "byok";
  output_text: string | null;
  latency_ms: number | null;
  cost_usd: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  composite_score: number | null;
  scores: Record<string, number> | null;
  error_message: string | null;
  safety_status: "safe" | "flagged" | "blocked" | null;
  pii_redacted: boolean;
  raw_output_stored: boolean;
  created_at: string;
}

export interface ApiKey {
  id: string;
  name: string;
  key_prefix: string;    // DB column name (was 'prefix' in old type)
  scopes: string[];
  byok_provider: string | null;
  is_byok: boolean;      // computed in view: byok_provider IS NOT NULL
  last_used_at: string | null;
  expires_at: string | null;
  created_at: string;
  /** Promote-only keys can be limited to these prompts; null/absent = every prompt in the org. */
  allowed_prompt_ids?: string[] | null;
}

export interface ModelConfig {
  model_id: string;
  provider: string;
  display_name: string;
  input_cost_per_1k: number;   // DB unit — multiply by 1000 for per-million display
  output_cost_per_1k: number;
  context_window: number;
  max_output_tokens: number;
  supports_system_prompt: boolean;
}

export interface TeamMember {
  id: string;
  email: string;
  display_name: string | null;
  role: Role;
  joined_at: string;
  last_login_at: string | null;
}

export interface UsageSummary {
  usage_date: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
}

export interface RateLimitStatus {
  dimension: string;
  used: number;
  limit: number;
  resets_at: string | null;
}

// ── API usage (GET /dashboard/usage) ───────────────────────────────────────────

export type UsageRange = "24h" | "7d" | "30d";

export interface UsageFailedBy {
  auth: number;
  rate_limited: number;
  client: number;
  server: number;
}

export interface UsageTotals {
  requests: number;
  succeeded: number;
  failed: number;
  failed_by: UsageFailedBy;
  /** 0..1, null when there were no requests */
  success_rate: number | null;
}

export interface UsageSeriesPoint { t: string; succeeded: number; failed: number }
export interface UsageKeyRow { api_key_id: string | null; name: string | null; key_prefix: string | null; requests: number; failed: number }
export interface UsagePromptRow { slug: string; requests: number; failed: number }
export interface UsageRouteRow { route: string; requests: number; failed: number; p95_ms: number | null }
export interface UsageSdkRow { sdk_version: string; requests: number; failed: number }

export interface UsageFailure {
  request_id: string;
  route: string;
  method: string;
  status: number;
  error_code: string | null;
  key_name: string | null;
  key_prefix: string | null;
  prompt_slug: string | null;
  created_at: string;
}

export interface UsageResponse {
  totals: UsageTotals;
  latency: { p50_ms: number | null; p95_ms: number | null };
  series: UsageSeriesPoint[];
  by_key: UsageKeyRow[];
  by_prompt: UsagePromptRow[];
  by_route: UsageRouteRow[];
  by_sdk_version: UsageSdkRow[];
  recent_failures: UsageFailure[];
  range: { key: UsageRange; from: string; to: string; bucket: "hour" | "day" };
}
