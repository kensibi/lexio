import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import { verifyQStashSignature } from "../_shared/qstash.ts";

const SCORING_CRITERIA = ["relevance", "clarity", "accuracy", "conciseness"];

async function scoreWithHaiku(output: string, criterion: string): Promise<number> {
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY not set");

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 10,
      messages: [{
        role: "user",
        content: `Rate the following text on ${criterion} from 0.0 to 1.0. Reply with only a decimal number.\n\nText: ${output.slice(0, 2000)}`,
      }],
    }),
  });

  if (!res.ok) throw new Error(`Scoring failed: ${res.status}`);
  const data = await res.json();
  const score = parseFloat(data.content?.[0]?.text ?? "0.5");
  return isNaN(score) ? 0.5 : Math.min(1, Math.max(0, score));
}

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();
  if (!verifyQStashSignature(req)) return errorResponse("Unauthorized", 401);

  try {
    const { result_id, comparison_id, model_id } = await req.json();
    if (!result_id) return errorResponse("result_id required");

    const db = serviceClient();
    const { data: result } = await db
      .schema("private" as never)
      .from("comparison_results")
      .select("output_text")
      .eq("id", result_id)
      .single();

    if (!result?.output_text) return jsonResponse({ skipped: true });

    const scores: Record<string, number> = {};
    for (const criterion of SCORING_CRITERIA) {
      scores[criterion] = await scoreWithHaiku(result.output_text, criterion);
    }

    const compositeScore = Object.values(scores).reduce((a, b) => a + b, 0) / SCORING_CRITERIA.length;

    await db.schema("private" as never).from("comparison_results").update({
      scores,
      composite_score: compositeScore,
    }).eq("id", result_id);

    return jsonResponse({ result_id, composite_score: compositeScore, scores });
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
