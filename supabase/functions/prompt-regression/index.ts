import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveApiKeyContext, serviceClient } from "../_shared/auth.ts";
import { checkRateLimit } from "../_shared/rate-limit.ts";
import {
  invokeModel,
  resolveProviderKey,
  loadModelConfigs,
} from "../_shared/providers.ts";
import {
  CRITERION_SYSTEM_PROMPT,
  type EvalCriterion,
  buildCriterionPrompt,
  parseCriterionScore,
} from "../_shared/evaluator.ts";

const MAX_TEST_CASES = 20;
const DEFAULT_EVAL_MODEL_ID =
  Deno.env.get("DEFAULT_EVAL_MODEL_ID") ?? "deepseek/deepseek-chat-v4-free";

const DEFAULT_CRITERIA: EvalCriterion[] = [
  {
    name: "quality",
    description: "Overall quality, accuracy, and helpfulness of the response",
  },
];

interface TestCaseInput {
  inputs?: Record<string, string>;
  reference_answer?: string;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    const kCtx = await resolveApiKeyContext(req);
    if (!kCtx.scopes.includes("write")) {
      return errorResponse("API key missing write scope", 403);
    }
    const orgId = kCtx.orgId;

    const rl = await checkRateLimit(orgId);
    if (!rl.allowed) {
      return jsonResponse({ error: "Rate limit exceeded" }, 429, {
        "X-RateLimit-Limit": String(rl.limit),
        "X-RateLimit-Remaining": "0",
      });
    }

    const body = await req.json();
    const {
      prompt_slug,
      candidate_label,
      candidate_version,
      model_id,
      threshold = 0,
      test_cases = [],
    } = body;

    const evalCriteria: EvalCriterion[] =
      Array.isArray(body.eval_criteria) && body.eval_criteria.length
        ? body.eval_criteria
        : DEFAULT_CRITERIA;

    if (!prompt_slug) return errorResponse("prompt_slug required");
    if (candidate_label == null && candidate_version == null) {
      return errorResponse("candidate_label or candidate_version required");
    }
    if (!test_cases.length) return errorResponse("test_cases required (min 1)");
    if (test_cases.length > MAX_TEST_CASES) {
      return errorResponse(`test_cases exceeds limit of ${MAX_TEST_CASES}`);
    }

    const db = serviceClient();
    const privateDb = db.schema("private" as never);

    // Resolve prompt by slug
    // @ts-ignore
    const { data: prompt } = await privateDb
      .from("prompts")
      .select("id")
      .eq("organisation_id", orgId)
      .eq("slug", prompt_slug)
      .is("deleted_at", null)
      .single();

    if (!prompt) return errorResponse(`Prompt not found: ${prompt_slug}`, 404);

    // Resolve stable (baseline) version
    // @ts-ignore
    const { data: stablePv } = await privateDb
      .from("prompt_versions")
      .select("id, version_number, system_prompt, user_prompt_template")
      .eq("prompt_id", prompt.id)
      .eq("is_stable", true)
      .maybeSingle();

    if (!stablePv) {
      return errorResponse("No stable version found for prompt", 404);
    }

    // Resolve candidate version by label or version number
    let candidateQuery = (privateDb as ReturnType<typeof db.schema>)
      .from("prompt_versions")
      .select("id, version_number, system_prompt, user_prompt_template")
      .eq("prompt_id", prompt.id);

    if (candidate_version != null) {
      // @ts-ignore
      candidateQuery = candidateQuery.eq("version_number", candidate_version);
    } else {
      // @ts-ignore
      candidateQuery = candidateQuery.eq("label", candidate_label);
    }

    // @ts-ignore
    const { data: candidatePv } = await candidateQuery.maybeSingle();

    if (!candidatePv) {
      return errorResponse(
        `Candidate version not found: ${candidate_version ?? candidate_label}`,
        404,
      );
    }

    if (stablePv.id === candidatePv.id) {
      return errorResponse("Candidate and baseline resolve to the same version", 400);
    }

    // Resolve the inference model
    const allModels = await loadModelConfigs(db);
    const inferenceModel = model_id
      ? allModels.find((m) => m.model_id === model_id)
      : allModels[0];

    if (!inferenceModel) {
      return errorResponse(
        model_id ? `Model not found: ${model_id}` : "No active models configured",
        400,
      );
    }

    const { key: inferenceKey } = await resolveProviderKey(
      inferenceModel.provider,
      orgId,
      privateDb,
    );

    // Resolve the judge model for scoring
    const judgeModel =
      allModels.find((m) => m.model_id === DEFAULT_EVAL_MODEL_ID) ?? allModels[0];
    const { key: judgeKey } = await resolveProviderKey(judgeModel.provider, orgId, privateDb);

    // Interpolate template variables
    const interpolate = (template: string, inputs: Record<string, string>) => {
      let t = template;
      for (const [k, v] of Object.entries(inputs)) {
        t = t.replaceAll(`{{${k}}}`, v);
      }
      return t;
    };

    // Score a single output against all criteria; returns normalised 0-1
    const scoreOutput = async (
      promptText: string,
      outputText: string,
      referenceAnswer: string | null,
    ): Promise<number> => {
      const scores = await Promise.all(
        evalCriteria.map(async (criterion) => {
          const judgePrompt = buildCriterionPrompt(
            criterion,
            promptText,
            outputText,
            referenceAnswer,
          );
          const res = await invokeModel({
            model: judgeModel,
            systemPrompt: CRITERION_SYSTEM_PROMPT,
            userPrompt: judgePrompt,
            maxTokens: 256,
            temperature: 0,
            apiKey: judgeKey,
          });
          return parseCriterionScore(res.output, criterion.name).score;
        }),
      );
      const avg = scores.reduce((s, n) => s + n, 0) / scores.length;
      return avg / 5; // normalise 1-5 → 0-1
    };

    // Run all test cases in parallel — baseline and candidate simultaneously
    const caseResults = await Promise.all(
      (test_cases as TestCaseInput[]).map(async (tc) => {
        const inputs = tc.inputs ?? {};
        const referenceAnswer = tc.reference_answer ?? null;

        const baselinePrompt = interpolate(stablePv.user_prompt_template, inputs);
        const candidatePrompt = interpolate(candidatePv.user_prompt_template, inputs);

        const [baselineRes, candidateRes] = await Promise.all([
          invokeModel({
            model: inferenceModel,
            systemPrompt: stablePv.system_prompt ?? null,
            userPrompt: baselinePrompt,
            apiKey: inferenceKey,
          }),
          invokeModel({
            model: inferenceModel,
            systemPrompt: candidatePv.system_prompt ?? null,
            userPrompt: candidatePrompt,
            apiKey: inferenceKey,
          }),
        ]);

        const [baselineScore, candidateScore] = await Promise.all([
          scoreOutput(baselinePrompt, baselineRes.output, referenceAnswer),
          scoreOutput(candidatePrompt, candidateRes.output, referenceAnswer),
        ]);

        return {
          inputs,
          baseline_output: baselineRes.output,
          candidate_output: candidateRes.output,
          baseline_score: baselineScore,
          candidate_score: candidateScore,
          delta: candidateScore - baselineScore,
        };
      }),
    );

    const overallBaseline =
      caseResults.reduce((s, r) => s + r.baseline_score, 0) / caseResults.length;
    const overallCandidate =
      caseResults.reduce((s, r) => s + r.candidate_score, 0) / caseResults.length;
    const delta = overallCandidate - overallBaseline;

    return jsonResponse({
      passed: delta >= threshold,
      prompt_slug,
      baseline_version: stablePv.version_number,
      candidate_version: candidatePv.version_number,
      baseline_score: overallBaseline,
      candidate_score: overallCandidate,
      delta,
      threshold,
      results: caseResults,
    });
  } catch (err) {
    console.error("[prompt-regression]", (err as Error).message);
    return errorResponse((err as Error).message, 500);
  }
});
