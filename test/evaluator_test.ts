import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { parseCriterionScore, buildCriterionPrompt } from "../supabase/functions/_shared/evaluator.ts";

Deno.test("parseCriterionScore - valid JSON", () => {
  const raw = 'Some reasoning here. {"score": 4, "max": 5, "reasoning": "good output"}';
  const result = parseCriterionScore(raw, "accuracy");
  assertEquals(result.name, "accuracy");
  assertEquals(result.score, 4);
  assertEquals(result.max, 5);
  assertEquals(result.reasoning, "good output");
});

Deno.test("parseCriterionScore - malformed JSON returns score 3", () => {
  const raw = "no json here at all";
  const result = parseCriterionScore(raw, "clarity");
  assertEquals(result.score, 3);
  assertEquals(result.reasoning, "parse_failed");
});

Deno.test("parseCriterionScore - score clamped above 5", () => {
  const raw = '{"score": 9, "max": 5, "reasoning": "too high"}';
  const result = parseCriterionScore(raw, "accuracy");
  assertEquals(result.score, 5);
});

Deno.test("parseCriterionScore - score clamped below 1", () => {
  const raw = '{"score": -2, "max": 5, "reasoning": "too low"}';
  const result = parseCriterionScore(raw, "accuracy");
  assertEquals(result.score, 1);
});

Deno.test("buildCriterionPrompt - contains criterion name", () => {
  const prompt = buildCriterionPrompt({ name: "accuracy" }, "What is 2+2?", "4");
  assertEquals(prompt.includes("accuracy"), true);
});

Deno.test("buildCriterionPrompt - contains description", () => {
  const prompt = buildCriterionPrompt(
    { name: "accuracy", description: "Is it correct?" },
    "prompt",
    "output",
  );
  assertEquals(prompt.includes("Is it correct?"), true);
});

Deno.test("buildCriterionPrompt - contains reference answer", () => {
  const prompt = buildCriterionPrompt({ name: "accuracy" }, "What is 2+2?", "4", "The answer is 4");
  assertEquals(prompt.includes("The answer is 4"), true);
});

Deno.test("buildCriterionPrompt - contains user prompt and output", () => {
  const prompt = buildCriterionPrompt({ name: "accuracy" }, "What is 2+2?", "The answer is four");
  assertEquals(prompt.includes("What is 2+2?"), true);
  assertEquals(prompt.includes("The answer is four"), true);
});

Deno.test("buildCriterionPrompt - truncates long output", () => {
  const longOutput = "x".repeat(3000);
  const prompt = buildCriterionPrompt({ name: "accuracy" }, "prompt", longOutput);
  assertEquals(prompt.includes("x".repeat(2500)), true);
  assertEquals(prompt.includes("x".repeat(2501)), false);
});

Deno.test("buildCriterionPrompt - truncates long user prompt", () => {
  const longPrompt = "y".repeat(1000);
  const prompt = buildCriterionPrompt({ name: "accuracy" }, longPrompt, "output");
  assertEquals(prompt.includes("y".repeat(800)), true);
  assertEquals(prompt.includes("y".repeat(801)), false);
});
