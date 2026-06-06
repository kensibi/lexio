import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import { verifyQStashSignature, publish } from "../_shared/qstash.ts";
import * as redis from "../_shared/redis.ts";
import { decryptByok } from "../_shared/crypto.ts";

interface ModelConfig {
  model_id: string;
  provider: string;
  invocation_url: string;
  input_cost_per_1k: number;
}

async function getActiveModels(db: ReturnType<typeof serviceClient>): Promise<ModelConfig[]> {
  const e = redis.env();
  try {
    const cached = await redis.get(`lx:${e}:models:active`);
    if (cached) return JSON.parse(cached);
  } catch { /* fall through to DB */ }

  const { data } = await db
    .schema("private" as never)
    .from("model_configurations")
    .select("model_id, provider, invocation_url, input_cost_per_1k")
    .eq("is_active", true);
  return data ?? [];
}

async function callLLM(
  model: ModelConfig,
  prompt: string,
  orgId: string,
  db: ReturnType<typeof serviceClient>,
): Promise<{ output: string; inputTokens: number; outputTokens: number; latencyMs: number }> {
  const start = Date.now();

  // Resolve provider API key: prefer BYOK from org's api_keys
  let apiKey: string | null = null;
  const { data: byokKey } = await db
    .schema("private" as never)
    .from("api_keys")
    .select("byok_encrypted_key, byok_provider")
    .eq("organisation_id", orgId)
    .eq("byok_provider", model.provider)
    .is("revoked_at", null)
    .limit(1)
    .maybeSingle();

  if (byokKey?.byok_encrypted_key) {
    const { plaintext } = await decryptByok(byokKey.byok_encrypted_key);
    apiKey = plaintext;
  } else {
    // Fall back to platform keys
    const providerKeyMap: Record<string, string> = {
      anthropic: "ANTHROPIC_API_KEY",
      openai: "OPENAI_API_KEY",
      google: "GOOGLE_API_KEY",
    };
    apiKey = Deno.env.get(providerKeyMap[model.provider] ?? "") ?? null;
  }

  if (!apiKey) throw new Error(`No API key available for provider ${model.provider}`);

  const res = await fetch(model.invocation_url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: model.model_id, messages: [{ role: "user", content: prompt }], max_tokens: 4096 }),
  });

  if (!res.ok) throw new Error(`LLM call failed: ${res.status} ${await res.text()}`);

  const data = await res.json();
  const latencyMs = Date.now() - start;

  // Normalize response across providers
  const output = data.choices?.[0]?.message?.content ?? data.content?.[0]?.text ?? "";
  const inputTokens = data.usage?.input_tokens ?? data.usage?.prompt_tokens ?? 0;
  const outputTokens = data.usage?.output_tokens ?? data.usage?.completion_tokens ?? 0;

  return { output, inputTokens, outputTokens, latencyMs };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();
  if (!verifyQStashSignature(req)) return errorResponse("Unauthorized", 401);

  try {
    const { comparison_id, org_id, model_ids } = await req.json();
    if (!comparison_id || !org_id || !model_ids?.length) return errorResponse("Missing required fields");

    const db = serviceClient();

    // Load comparison
    const { data: comparison } = await db
      .schema("private" as never)
      .from("comparisons")
      .select("*, prompt_versions(template, variable_schema)")
      .eq("id", comparison_id)
      .eq("organisation_id", org_id)
      .single();

    if (!comparison) return errorResponse("Comparison not found", 404);

    // Build final prompt text
    let promptText: string = comparison.raw_prompt_text ?? "";
    if (comparison.prompt_versions?.template) {
      promptText = comparison.prompt_versions.template;
      for (const [k, v] of Object.entries(comparison.variable_values ?? {})) {
        promptText = promptText.replace(new RegExp(`\\{\\{${k}\\}\\}`, "g"), String(v));
      }
    }

    // Update status to running
    await db.schema("private" as never).from("comparisons").update({ status: "running" }).eq("id", comparison_id);

    const activeModels = await getActiveModels(db);
    const modelsToRun = activeModels.filter((m) => model_ids.includes(m.model_id));

    // Run LLM calls in parallel
    const results = await Promise.allSettled(
      modelsToRun.map(async (model) => {
        const { output, inputTokens, outputTokens, latencyMs } = await callLLM(model, promptText, org_id, db);
        const costUsd = (inputTokens / 1000) * Number(model.input_cost_per_1k);

        const invocationSource = (await db
          .schema("private" as never)
          .from("api_keys")
          .select("id")
          .eq("organisation_id", org_id)
          .eq("byok_provider", model.provider)
          .is("revoked_at", null)
          .limit(1)
          .maybeSingle()).data ? "byok" : "platform";

        const { data: result } = await db
          .schema("private" as never)
          .from("comparison_results")
          .insert({
            comparison_id,
            model_id: model.model_id,
            invocation_source: invocationSource,
            output_text: output,
            input_tokens: inputTokens,
            output_tokens: outputTokens,
            cost_usd: costUsd,
            latency_ms: latencyMs,
          })
          .select("id")
          .single();

        // Record billing event
        await db.schema("private" as never).from("token_usage").insert({
          organisation_id: org_id,
          comparison_id,
          model_id: model.model_id,
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          cost_usd: costUsd,
        });

        // Kick off scoring
        await publish("score-outputs", { result_id: result?.id, comparison_id, model_id: model.model_id }).catch(() => {});

        return result?.id;
      }),
    );

    const failed = results.filter((r) => r.status === "rejected");
    const allFailed = failed.length === modelsToRun.length;

    await db.schema("private" as never).from("comparisons")
      .update({ status: allFailed ? "failed" : "complete" })
      .eq("id", comparison_id);

    // Increment monthly invocation counter
    const e = redis.env();
    const ym = new Date().toISOString().slice(0, 7).replace("-", "");
    try {
      await redis.incr(`lx:${e}:invocations:${org_id}:${ym}`);
    } catch { /* non-fatal */ }

    return jsonResponse({ comparison_id, status: allFailed ? "failed" : "complete" });
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
