import { serviceClient } from "./auth.ts";
import * as redis from "./redis.ts";

// Full model config shape from private.model_configurations
export interface ModelConfig {
  model_id: string;
  provider: string;
  display_name: string;
  invocation_url: string;
  auth_header_name: string;
  auth_header_prefix: string | null;
  request_format: "anthropic_messages" | "openai_chat" | "google_generate";
  response_output_path: string;
  response_input_tokens_path: string;
  response_output_tokens_path: string;
  input_cost_per_1k: number;
  output_cost_per_1k: number;
  context_window: number;
  max_output_tokens: number;
  supports_system_prompt: boolean;
  extra_headers: Record<string, string> | null;
  extra_body_fields: Record<string, unknown> | null;
}

export interface InvokeRequest {
  model: ModelConfig;
  systemPrompt: string | null;
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
  apiKey: string; // resolved by caller — never fetched inside this module
}

export interface InvokeResult {
  output: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  latencyMs: number;
}

// ── Request body builders ────────────────────────────────────────────────────

function buildAnthropicBody(req: InvokeRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: req.model.model_id,
    max_tokens: req.maxTokens ?? req.model.max_output_tokens,
    messages: [{ role: "user", content: req.userPrompt }],
    ...req.model.extra_body_fields,
  };
  if (req.systemPrompt && req.model.supports_system_prompt) {
    body.system = req.systemPrompt;
  }
  if (req.temperature !== undefined) body.temperature = req.temperature;
  return body;
}

function buildOpenAIBody(req: InvokeRequest): Record<string, unknown> {
  const messages: Array<{ role: string; content: string }> = [];
  if (req.systemPrompt && req.model.supports_system_prompt) {
    messages.push({ role: "system", content: req.systemPrompt });
  }
  messages.push({ role: "user", content: req.userPrompt });
  const body: Record<string, unknown> = {
    model: req.model.model_id,
    max_tokens: req.maxTokens ?? req.model.max_output_tokens,
    messages,
    ...req.model.extra_body_fields,
  };
  if (req.temperature !== undefined) body.temperature = req.temperature;
  return body;
}

function buildGoogleBody(req: InvokeRequest): Record<string, unknown> {
  const contents: Array<{ role: string; parts: Array<{ text: string }> }> = [];
  if (req.systemPrompt && req.model.supports_system_prompt) {
    // Google uses systemInstruction at top level, not in contents
    return {
      systemInstruction: { parts: [{ text: req.systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: req.userPrompt }] }],
      generationConfig: {
        maxOutputTokens: req.maxTokens ?? req.model.max_output_tokens,
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      },
      ...req.model.extra_body_fields,
    };
  }
  contents.push({ role: "user", parts: [{ text: req.userPrompt }] });
  return {
    contents,
    generationConfig: {
      maxOutputTokens: req.maxTokens ?? req.model.max_output_tokens,
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    },
    ...req.model.extra_body_fields,
  };
}

// ── JSONPath resolver (dot-notation only, supports array index) ──────────────

function resolvePath(obj: unknown, path: string): unknown {
  return path.split(".").reduce((cur: unknown, key: string) => {
    if (cur === null || cur === undefined) return undefined;
    const idx = parseInt(key);
    if (!isNaN(idx)) return (cur as unknown[])[idx];
    return (cur as Record<string, unknown>)[key];
  }, obj);
}

// ── Core invocation ──────────────────────────────────────────────────────────

export async function invokeModel(req: InvokeRequest): Promise<InvokeResult> {
  const start = Date.now();

  let body: Record<string, unknown>;
  switch (req.model.request_format) {
    case "anthropic_messages": body = buildAnthropicBody(req); break;
    case "openai_chat":        body = buildOpenAIBody(req); break;
    case "google_generate":    body = buildGoogleBody(req); break;
    default: throw new Error(`Unknown request_format: ${req.model.request_format}`);
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...req.model.extra_headers,
  };
  // Build auth header — never log apiKey
  const authValue = req.model.auth_header_prefix
    ? `${req.model.auth_header_prefix} ${req.apiKey}`
    : req.apiKey;
  headers[req.model.auth_header_name] = authValue;

  const res = await fetch(req.model.invocation_url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    // Never include apiKey in error message
    throw new Error(`Provider ${req.model.provider} returned ${res.status}: ${errText}`);
  }

  const data = await res.json();
  const latencyMs = Date.now() - start;

  const output = String(resolvePath(data, req.model.response_output_path) ?? "");
  const inputTokens = Number(resolvePath(data, req.model.response_input_tokens_path) ?? 0);
  const outputTokens = Number(resolvePath(data, req.model.response_output_tokens_path) ?? 0);
  const totalTokens = inputTokens + outputTokens;
  const costUsd =
    (inputTokens / 1000) * Number(req.model.input_cost_per_1k) +
    (outputTokens / 1000) * Number(req.model.output_cost_per_1k);

  return { output, inputTokens, outputTokens, totalTokens, costUsd, latencyMs };
}

// ── BYOK / platform key resolution ──────────────────────────────────────────

const PLATFORM_KEY_MAP: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  // self-hosted endpoints optionally protected by a bearer token
  "self-hosted": "SELF_HOSTED_JUDGE_API_KEY",
};

export async function resolveProviderKey(
  provider: string,
  orgId: string,
  // deno-lint-ignore no-explicit-any
  db: any,
): Promise<{ key: string; source: "byok" | "platform" }> {
  const { data: byokRow } = await db
    .from("api_keys")
    .select("byok_vault_secret_id")
    .eq("organisation_id", orgId)
    .eq("byok_provider", provider)
    .is("revoked_at", null)
    .or("expires_at.is.null,expires_at.gt." + new Date().toISOString())
    .limit(1)
    .maybeSingle();

  if (byokRow?.byok_vault_secret_id) {
    // Use the root (unscoped) service client so the RPC targets the public schema
    // where the byok_get_secret vault wrapper function lives.
    const { data: secret, error } = await serviceClient().rpc("byok_get_secret", {
      p_id: byokRow.byok_vault_secret_id,
    });
    if (error || !secret) throw new Error(`Failed to retrieve BYOK key for provider: ${provider}`);
    return { key: secret as string, source: "byok" };
  }

  const envVar = PLATFORM_KEY_MAP[provider];
  // self-hosted endpoints may have no auth — return empty string rather than throw
  const platformKey = envVar ? (Deno.env.get(envVar) ?? "") : undefined;
  if (platformKey === undefined) throw new Error(`No API key available for provider: ${provider}`);
  return { key: platformKey, source: "platform" };
}

// ── Active model config loader (Redis → DB fallback) ─────────────────────────

export async function loadModelConfigs(
  // deno-lint-ignore no-explicit-any
  db: any,
): Promise<ModelConfig[]> {
  const isReachableFromEdge = (model: ModelConfig) =>
    !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(model.invocation_url);

  const e = redis.env();
  try {
    const cached = await redis.get(`lx:${e}:models:active`);
    if (cached) return (JSON.parse(cached) as ModelConfig[]).filter(isReachableFromEdge);
  } catch { /* fall through */ }

  // @ts-ignore
  const { data } = await db
    .schema("private" as never)
    .from("model_configurations")
    .select("*")
    .eq("is_active", true);
  return ((data ?? []) as ModelConfig[]).filter(isReachableFromEdge);
}

// ── Idempotent Redis INCR via Lua eval ────────────────────────────────────────
// Increments a counter only if the done-marker key does not exist.
// Returns 1 if incremented, 0 if already done (retry-safe).
export async function idempotentIncr(
  counterKey: string,
  doneMarkerKey: string,
  amount: number,
  markerTtlSeconds = 604800, // 7 days
): Promise<number> {
  const BASE = Deno.env.get("UPSTASH_REDIS_REST_URL")!;
  const TOKEN = Deno.env.get("UPSTASH_REDIS_REST_TOKEN")!;

  const script = `
    local exists = redis.call('EXISTS', KEYS[2])
    if exists == 1 then return 0 end
    redis.call('INCRBY', KEYS[1], ARGV[1])
    redis.call('SET', KEYS[2], '1', 'EX', ARGV[2])
    return 1
  `;

  const res = await fetch(`${BASE}/eval`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify([script, 2, counterKey, doneMarkerKey, String(amount), String(markerTtlSeconds)]),
  });

  if (!res.ok) throw new Error(`Redis eval failed: ${res.status}`);
  const { result } = await res.json();
  return result as number;
}
