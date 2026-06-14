import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient, resolveApiKeyContext, resolveAuthContext } from "../_shared/auth.ts";
import { invokeModel, resolveProviderKey, loadModelConfigs } from "../_shared/providers.ts";

const DEFAULT_MODEL = "deepseek/deepseek-chat-v4-free";

const SYSTEM_PROMPT = `You are an expert prompt engineer. Analyze the provided prompt and model outputs, then suggest 1-3 ranked improvements.
Return ONLY a valid JSON array with no markdown or extra text. Each element must have:
{"revised_prompt_text": string, "rationale": string, "confidence": number (0-1), "estimated_token_direction": "lower"|"same"|"higher"}`;

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    let orgId: string;

    const apiKeyHeader = req.headers.get("x-api-key");
    if (apiKeyHeader) {
      const ctx = await resolveApiKeyContext(req);
      orgId = ctx.orgId;
    } else {
      const ctx = await resolveAuthContext(req);
      orgId = ctx.orgId;
    }

    const { comparison_id } = await req.json();
    if (!comparison_id) return errorResponse("comparison_id required");

    const db = serviceClient();
    const privateDb = db.schema("private" as never);

    // @ts-ignore
    const { data: comparison } = await privateDb
      .from("comparisons")
      .select("id, organisation_id, raw_prompt_text, prompt_version_id, variable_values")
      .eq("id", comparison_id)
      .eq("organisation_id", orgId)
      .single();

    if (!comparison) return errorResponse("Comparison not found", 404);

    let promptText = comparison.raw_prompt_text ?? "";
    if (comparison.prompt_version_id) {
      // @ts-ignore
      const { data: pv } = await privateDb
        .from("prompt_versions")
        .select("user_prompt_template")
        .eq("id", comparison.prompt_version_id)
        .single();
      if (pv?.user_prompt_template) {
        promptText = pv.user_prompt_template;
        for (const [k, v] of Object.entries(comparison.variable_values ?? {})) {
          promptText = promptText.replaceAll(`{{${k}}}`, String(v));
        }
      }
    }

    // @ts-ignore
    const { data: results } = await privateDb
      .from("comparison_results")
      .select("model_id, output_text, composite_score")
      .eq("comparison_id", comparison_id)
      .not("output_text", "is", null);

    const outputsSummary = (results ?? []).map((r: { model_id: string; output_text: string; composite_score: number }) =>
      `Model: ${r.model_id}\nScore: ${r.composite_score ?? "N/A"}\nOutput: ${(r.output_text ?? "").slice(0, 600)}`
    ).join("\n\n---\n\n");

    const userPromptText = `Original prompt:\n${promptText.slice(0, 1000)}\n\nModel outputs:\n${outputsSummary.slice(0, 2000)}`;

    const allModels = await loadModelConfigs(db);
    const model = allModels.find((m) => m.model_id === DEFAULT_MODEL);
    if (!model) return errorResponse(`Model not found: ${DEFAULT_MODEL}`, 400);

    const { key } = await resolveProviderKey(model.provider, orgId, privateDb);

    const res = await invokeModel({
      model,
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: userPromptText,
      maxTokens: 1024,
      temperature: 0.3,
      apiKey: key,
    });

    let suggestions: unknown[];
    try {
      const match = res.output.match(/\[[\s\S]*\]/);
      suggestions = JSON.parse(match ? match[0] : res.output);
    } catch {
      return errorResponse("Failed to parse model response as JSON", 502);
    }

    const rows = (suggestions as Array<{
      revised_prompt_text: string;
      rationale: string;
      confidence: number;
      estimated_token_direction: string;
    }>).map((s) => ({
      organisation_id: orgId,
      comparison_id,
      prompt_version_id: comparison.prompt_version_id ?? null,
      revised_prompt_text: String(s.revised_prompt_text ?? "").slice(0, 10000),
      rationale: String(s.rationale ?? "").slice(0, 2000),
      confidence: Math.min(1, Math.max(0, Number(s.confidence ?? 0.5))),
      estimated_token_direction: ["lower", "same", "higher"].includes(s.estimated_token_direction)
        ? s.estimated_token_direction : "same",
      eval_model_id: DEFAULT_MODEL,
    }));

    // @ts-ignore
    const { data: inserted } = await privateDb
      .from("prompt_suggestions")
      .insert(rows)
      .select("id, revised_prompt_text, rationale, confidence, estimated_token_direction, created_at");

    return jsonResponse({ suggestions: inserted });
  } catch (e) {
    console.error("[generate-suggestions]", (e as Error).message);
    return errorResponse((e as Error).message, 500);
  }
});
