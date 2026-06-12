import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import { verifyQStashSignature } from "../_shared/qstash.ts";
import { invokeModel, resolveProviderKey, loadModelConfigs, type ModelConfig } from "../_shared/providers.ts";

const DEFAULT_EVAL_MODEL_ID = Deno.env.get("DEFAULT_EVAL_MODEL_ID") ?? "deepseek/deepseek-chat-v4-free";
const CONSENSUS_MODEL_ID = "openai/gpt-4o-mini";
// Score divergence threshold that triggers a consensus re-check (out of 5)
const CONSENSUS_DIVERGENCE_THRESHOLD = 1;

// System prompt shared across all parallel criterion calls.
// CoT requirement: two sentences of reasoning before the score.
const CRITERION_SYSTEM_PROMPT = `You are an impartial evaluator scoring a language model output on a single criterion.
First write exactly two sentences explaining your reasoning. Then output a JSON object on the final line.
Return the JSON object last, with no text after it.

Required JSON format:
{"score": <integer 1-5>, "max": 5, "reasoning": "<your two sentences combined into one>"}`;

interface EvalCriterion {
  name: string;
  description?: string;
}

interface CriterionScore {
  name: string;
  score: number;
  max: number;
  reasoning: string;
}

function buildCriterionPrompt(
  criterion: EvalCriterion,
  userPrompt: string,
  outputText: string,
  referenceAnswer?: string | null,
): string {
  let prompt = `Criterion: ${criterion.name}`;
  if (criterion.description) prompt += `\nDefinition: ${criterion.description}`;
  if (referenceAnswer) prompt += `\n\nReference answer: ${referenceAnswer.slice(0, 500)}`;
  prompt += `\n\nOriginal prompt:\n${userPrompt.slice(0, 800)}`;
  prompt += `\n\nOutput to evaluate:\n${outputText.slice(0, 2500)}`;
  return prompt;
}

function parseCriterionScore(raw: string, criterionName: string): CriterionScore {
  const match = raw.match(/\{[^{}]*\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]);
      if (typeof parsed.score === "number") {
        return {
          name: criterionName,
          score: Math.min(5, Math.max(1, Math.round(parsed.score))),
          max: 5,
          reasoning: String(parsed.reasoning ?? "").slice(0, 300),
        };
      }
    } catch { /* fall through */ }
  }
  return { name: criterionName, score: 3, max: 5, reasoning: "parse_failed" };
}

async function scoreCriterion(
  criterion: EvalCriterion,
  judgeModel: ModelConfig,
  apiKey: string,
  userPrompt: string,
  outputText: string,
  referenceAnswer?: string | null,
): Promise<{ score: CriterionScore; inputTokens: number; outputTokens: number; costUsd: number }> {
  const res = await invokeModel({
    model: judgeModel,
    systemPrompt: CRITERION_SYSTEM_PROMPT,
    userPrompt: buildCriterionPrompt(criterion, userPrompt, outputText, referenceAnswer),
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

    const db = serviceClient();
    const privateDb = db.schema("private" as never);

    // ── Load comparison ───────────────────────────────────────────────────────
    // @ts-ignore
    const { data: comparison } = await privateDb
      .from("comparisons")
      .select("organisation_id, eval_criteria, eval_model_id, prompt_version_id, raw_prompt_text, variable_values")
      .eq("id", comparison_id)
      .single();

    if (!comparison) return errorResponse("Comparison not found", 404);

    const evalCriteria: EvalCriterion[] = comparison.eval_criteria ?? [];
    if (!evalCriteria.length) return jsonResponse({ skipped: true, reason: "no eval_criteria" });

    // ── Load result ───────────────────────────────────────────────────────────
    // @ts-ignore
    const { data: result } = await privateDb
      .from("comparison_results")
      .select("output_text, scores")
      .eq("id", result_id)
      .single();

    if (!result?.output_text) return jsonResponse({ skipped: true, reason: "no output_text" });
    if (result.scores?.eval_model_id) return jsonResponse({ skipped: true, reason: "already scored" });

    // ── Resolve prompt text ───────────────────────────────────────────────────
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

    // ── Resolve primary judge model ───────────────────────────────────────────
    const evalModelId = comparison.eval_model_id ?? DEFAULT_EVAL_MODEL_ID;
    const allModels = await loadModelConfigs(db);
    const judgeModel = allModels.find((m) => m.model_id === evalModelId);
    if (!judgeModel) return errorResponse(`Eval model not found: ${evalModelId}`, 400);

    const { key } = await resolveProviderKey(judgeModel.provider, comparison.organisation_id, privateDb);

    // ── PAE: fire one call per criterion in parallel ──────────────────────────
    const wallStart = Date.now();

    const criterionResults = await Promise.all(
      evalCriteria.map((c) =>
        scoreCriterion(c, judgeModel, key, userPrompt, result.output_text, reference_answer)
      ),
    );

    const evalLatencyMs = Date.now() - wallStart;

    let totalInputTokens = criterionResults.reduce((s, r) => s + r.inputTokens, 0);
    let totalOutputTokens = criterionResults.reduce((s, r) => s + r.outputTokens, 0);
    let totalCostUsd = criterionResults.reduce((s, r) => s + r.costUsd, 0);
    let primaryScores = criterionResults.map((r) => r.score);
    let consensusUsed = false;

    // ── Consensus check: re-score divergent criteria with fallback model ──────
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
          .filter((i) => primaryScores[i].score <= 5); // always check — first run establishes baseline

        // Only run consensus if we have a secondary model and > 0 criteria
        if (divergentIndices.length > 0) {
          const consensusResults = await Promise.all(
            evalCriteria.map((c) =>
              scoreCriterion(c, consensusModel, consensusKey, userPrompt, result.output_text, reference_answer)
            ),
          );

          // Replace primary score with frontier audit score where divergence > threshold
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
      } catch { /* consensus is best-effort — never block primary scores */ }
    }

    // ── Aggregate ─────────────────────────────────────────────────────────────
    const overall = primaryScores.reduce((s, r) => s + r.score, 0) / primaryScores.length;

    const scoresPayload = {
      criteria: primaryScores,
      overall,
      eval_model_id: evalModelId,
      eval_latency_ms: evalLatencyMs,
      eval_cost_usd: totalCostUsd,
      consensus_used: consensusUsed,
    };

    // ── Write scores ──────────────────────────────────────────────────────────
    // @ts-ignore
    await privateDb.from("comparison_results").update({
      scores: scoresPayload,
      composite_score: overall / 5,
    }).eq("id", result_id);

    // ── Track eval token usage (idempotent via UNIQUE result_id) ─────────────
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
