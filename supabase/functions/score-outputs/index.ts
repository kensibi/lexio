import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import { verifyQStashSignature } from "../_shared/qstash.ts";
import { invokeModel, resolveProviderKey, loadModelConfigs, type ModelConfig } from "../_shared/providers.ts";
import { invokeOllama, getOllamaBaseUrl, getOllamaModel } from "../_shared/ollama.ts";
import {
  CRITERION_SYSTEM_PROMPT,
  type EvalCriterion,
  type CriterionScore,
  buildCriterionPrompt,
  parseCriterionScore,
} from "../_shared/evaluator.ts";

const EVALUATOR_PROMPT_SLUG = "evaluator-criterion-judge";

// Fetches the judge system prompt from Lexio's prompt store by slug.
// Falls back to the hardcoded constant if the prompt hasn't been seeded yet.
// deno-lint-ignore no-explicit-any
async function resolveJudgeSystemPrompt(privateDb: any): Promise<string> {
  try {
    // @ts-ignore
    const { data: prompt } = await privateDb
      .from("prompts")
      .select("id")
      .eq("slug", EVALUATOR_PROMPT_SLUG)
      .is("deleted_at", null)
      .maybeSingle();

    if (!prompt) return CRITERION_SYSTEM_PROMPT;

    // @ts-ignore
    const { data: pv } = await privateDb
      .from("prompt_versions")
      .select("user_prompt_template")
      .eq("prompt_id", prompt.id)
      .eq("is_stable", true)
      .maybeSingle();

    return pv?.user_prompt_template ?? CRITERION_SYSTEM_PROMPT;
  } catch {
    return CRITERION_SYSTEM_PROMPT;
  }
}

const DEFAULT_EVAL_MODEL_ID = Deno.env.get("DEFAULT_EVAL_MODEL_ID") ?? "deepseek/deepseek-chat-v4-free";
const CONSENSUS_MODEL_ID = "openai/gpt-4o-mini";
const CONSENSUS_DIVERGENCE_THRESHOLD = 1;

async function scoreCriterion(
  criterion: EvalCriterion,
  judgeModel: ModelConfig | null,
  apiKey: string | null,
  userPrompt: string,
  outputText: string,
  referenceAnswer: string | null | undefined,
  ollamaEnabled: boolean,
  judgeSystemPrompt: string,
): Promise<{ score: CriterionScore; inputTokens: number; outputTokens: number; costUsd: number }> {
  const prompt = buildCriterionPrompt(criterion, userPrompt, outputText, referenceAnswer);

  if (ollamaEnabled) {
    try {
      const res = await invokeOllama({
        baseUrl: getOllamaBaseUrl(),
        model: getOllamaModel(),
        systemPrompt: judgeSystemPrompt,
        userPrompt: prompt,
        maxTokens: 256,
        temperature: 0,
      });
      return {
        score: parseCriterionScore(res.output, criterion.name),
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        costUsd: 0,
      };
    } catch (e) {
      if (!judgeModel || apiKey === null) throw e;
      console.warn(`[score-outputs] Ollama unavailable, falling back to ${judgeModel.model_id}:`, (e as Error).message);
    }
  }

  if (!judgeModel || apiKey === null) throw new Error("No fallback eval model configured");

  const res = await invokeModel({
    model: judgeModel,
    systemPrompt: judgeSystemPrompt,
    userPrompt: prompt,
    maxTokens: 256,
    temperature: 0,
    apiKey,
  });
  return {
    score: parseCriterionScore(res.output, criterion.name),
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
    costUsd: res.costUsd,
  };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();
  if (!verifyQStashSignature(req)) return errorResponse("Unauthorized", 401);

  try {
    const { result_id, comparison_id, reference_answer } = await req.json();
    if (!result_id || !comparison_id) return errorResponse("result_id and comparison_id required");

    const ollamaEnabled = Deno.env.get("OLLAMA_ENABLED") !== "false";

    const db = serviceClient();
    const privateDb = db.schema("private" as never);
    const judgeSystemPrompt = await resolveJudgeSystemPrompt(privateDb);

    // @ts-ignore
    const { data: comparison } = await privateDb
      .from("comparisons")
      .select("organisation_id, eval_criteria, eval_model_id, prompt_version_id, raw_prompt_text, variable_values")
      .eq("id", comparison_id)
      .single();

    if (!comparison) return errorResponse("Comparison not found", 404);

    const evalCriteria: EvalCriterion[] = comparison.eval_criteria ?? [];
    if (!evalCriteria.length) return jsonResponse({ skipped: true, reason: "no eval_criteria" });

    // @ts-ignore
    const { data: result } = await privateDb
      .from("comparison_results")
      .select("output_text, scores")
      .eq("id", result_id)
      .single();

    if (!result?.output_text) return jsonResponse({ skipped: true, reason: "no output_text" });
    if (result.scores?.eval_model_id) return jsonResponse({ skipped: true, reason: "already scored" });

    let userPrompt = comparison.raw_prompt_text ?? "";
    if (comparison.prompt_version_id) {
      // @ts-ignore
      const { data: pv } = await privateDb
        .from("prompt_versions")
        .select("user_prompt_template")
        .eq("id", comparison.prompt_version_id)
        .single();
      if (pv?.user_prompt_template) {
        userPrompt = pv.user_prompt_template;
        for (const [k, v] of Object.entries(comparison.variable_values ?? {})) {
          userPrompt = userPrompt.replaceAll(`{{${k}}}`, String(v));
        }
      }
    }

    const evalModelId = comparison.eval_model_id ?? DEFAULT_EVAL_MODEL_ID;

    const allModels = await loadModelConfigs(db);
    const judgeModel = allModels.find((m) => m.model_id === evalModelId);

    if (!judgeModel) return errorResponse(`Eval model not found: ${evalModelId}`, 400);

    const key = (await resolveProviderKey(judgeModel.provider, comparison.organisation_id, privateDb)).key;

    const wallStart = Date.now();

    const criterionResults = await Promise.all(
      evalCriteria.map((c) =>
        scoreCriterion(c, judgeModel!, key, userPrompt, result.output_text, reference_answer, ollamaEnabled, judgeSystemPrompt)
      ),
    );

    const evalLatencyMs = Date.now() - wallStart;

    let totalInputTokens = criterionResults.reduce((s, r) => s + r.inputTokens, 0);
    let totalOutputTokens = criterionResults.reduce((s, r) => s + r.outputTokens, 0);
    let totalCostUsd = criterionResults.reduce((s, r) => s + r.costUsd, 0);
    let primaryScores = criterionResults.map((r) => r.score);
    let consensusUsed = false;

    const consensusModel = allModels.find((m) => m.model_id === CONSENSUS_MODEL_ID);
    if (consensusModel) {
      try {
        const { key: consensusKey } = await resolveProviderKey(
          consensusModel.provider,
          comparison.organisation_id,
          privateDb,
        );

        const divergentIndices = evalCriteria
          .map((_, i) => i)
          .filter((i) => primaryScores[i].score <= 5);

        if (divergentIndices.length > 0) {
          const consensusResults = await Promise.all(
            evalCriteria.map((c) =>
              scoreCriterion(c, consensusModel, consensusKey, userPrompt, result.output_text, reference_answer, false, judgeSystemPrompt)
            ),
          );

          for (let i = 0; i < primaryScores.length; i++) {
            const diff = Math.abs(primaryScores[i].score - consensusResults[i].score.score);
            if (diff > CONSENSUS_DIVERGENCE_THRESHOLD) {
              primaryScores[i] = consensusResults[i].score;
              consensusUsed = true;
            }
            totalInputTokens += consensusResults[i].inputTokens;
            totalOutputTokens += consensusResults[i].outputTokens;
            totalCostUsd += consensusResults[i].costUsd;
          }
        }
      } catch { /* consensus is best-effort */ }
    }

    const overall = primaryScores.reduce((s, r) => s + r.score, 0) / primaryScores.length;

    const scoresPayload = {
      criteria: primaryScores,
      overall,
      eval_model_id: ollamaEnabled ? `ollama:${getOllamaModel()}` : evalModelId,
      eval_latency_ms: evalLatencyMs,
      eval_cost_usd: totalCostUsd,
      consensus_used: consensusUsed,
    };

    // @ts-ignore
    await privateDb.from("comparison_results").update({
      scores: scoresPayload,
      composite_score: overall / 5,
    }).eq("id", result_id);

    if (totalInputTokens > 0) {
      // @ts-ignore
      await privateDb.from("eval_token_usage").insert({
        organisation_id: comparison.organisation_id,
        comparison_id,
        result_id,
        model_id: evalModelId,
        input_tokens: totalInputTokens,
        output_tokens: totalOutputTokens,
        cost_usd: totalCostUsd,
      }, { onConflict: "result_id", ignoreDuplicates: true });
    }

    return jsonResponse({ result_id, overall, consensus_used: consensusUsed });
  } catch (e) {
    console.error("[score-outputs]", (e as Error).message);
    return errorResponse((e as Error).message, 500);
  }
});
