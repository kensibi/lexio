export const CRITERION_SYSTEM_PROMPT = `You are an impartial evaluator scoring a language model output on a single criterion.
First write exactly two sentences explaining your reasoning. Then output a JSON object on the final line.
Return the JSON object last, with no text after it.

Required JSON format:
{"score": <integer 1-5>, "max": 5, "reasoning": "<your two sentences combined into one>"}`;

export interface EvalCriterion {
  name: string;
  description?: string;
}

export interface CriterionScore {
  name: string;
  score: number;
  max: number;
  reasoning: string;
}

export function buildCriterionPrompt(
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

export function parseCriterionScore(raw: string, criterionName: string): CriterionScore {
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
