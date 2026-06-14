# LLM-as-a-Judge — Requirements and Design Options

**Version:** 1.0  
**Date:** 2026-06-07  
**Status:** Draft — options not yet decided

---

## 1. Problem Statement

Lexio runs multiple LLM models against the same prompt and produces comparison results. Today, those results are text outputs with token counts and costs. To be useful for systematic prompt engineering, teams need a way to know which output is objectively better — not just visually different.

Human review does not scale. Running evaluations across many prompts, model pairs, and iterations requires automated scoring that is consistent, explainable, and configurable per use case. LLM-as-a-Judge is the standard approach: a designated model evaluates outputs using user-defined criteria and returns structured scores.

---

## 2. Requirements

### 2.1 Functional Requirements

- The evaluation step must be optional. Comparisons without `eval_criteria` skip scoring entirely.
- Scores must be structured and numeric — not free-text summaries — so the frontend can rank, chart, and diff them across runs.
- Scoring criteria must be user-defined. Different teams evaluate on different dimensions (accuracy, tone, conciseness, instruction-following, factual correctness).
- Scores must be stored per-result per-criterion so individual model performance can be tracked over time.
- Evaluation must not block result delivery. Model outputs appear as soon as each model finishes; scores fill in after.
- Cost of evaluation invocations must be tracked separately from comparison invocations.
- Users must be able to choose which model acts as judge, not just which prompt it uses.
- Users must be able to bring their own judge model via BYOK — the same key resolution path used for comparison models applies to eval models.
- The platform must provide a sensible default judge (Claude Haiku) for users who do not configure one.

### 2.2 Non-Functional Requirements

- Eval invocations must be idempotent across QStash retries (same Stage 1/2 guard pattern as comparison invocations).
- Full eval model responses must never be logged — only scores and latency.
- Eval cost must not be counted against comparison token quotas; it is a separate billing line.
- Eval results must be returned in the same `TestRunResult` payload as comparison results so the SDK does not need a separate fetch.

### 2.3 Out of Scope (this version)

- Training or fine-tuning a dedicated eval model.
- Consensus scoring across multiple judge models.
- Human-in-the-loop override UI.

---

## 3. Data Model

### 3.1 Changes to `private.comparisons`

Two nullable columns added:

| Column | Type | Default | Purpose |
|---|---|---|---|
| `eval_model_id` | varchar(100) | null | Which model runs evaluation. Null → platform default judge. Must exist in `model_configurations`. |
| `eval_prompt_version_id` | uuid | null | Which prompt template the judge uses. Null → platform default eval prompt. FK → `private.prompt_versions`. |

Both columns are nullable. A comparison with neither set uses the platform default judge and default eval prompt. A comparison with both set is fully custom.

### 3.2 Changes to `private.comparison_results`

`scores` jsonb column already exists. Schema is formalised:

```
{
  "criteria": [
    {
      "name": "accuracy",
      "score": 4,
      "max": 5,
      "reasoning": "..."
    }
  ],
  "overall": 4.2,
  "eval_model_id": "claude-haiku-3-5",
  "eval_latency_ms": 1240,
  "eval_cost_usd": 0.000042
}
```

`eval_model_id`, `eval_latency_ms`, and `eval_cost_usd` are recorded inside the scores payload — not as top-level columns — to avoid a schema migration every time the eval structure changes.

### 3.3 New table: `private.eval_token_usage`

Separate from `private.token_usage` to keep eval cost distinct from comparison cost.

| Column | Type | Purpose |
|---|---|---|
| `id` | uuid PK | |
| `organisation_id` | uuid FK | |
| `comparison_id` | uuid FK | |
| `model_id` | varchar(100) | Which model acted as judge |
| `input_tokens` | integer | |
| `output_tokens` | integer | |
| `cost_usd` | numeric(12,8) | |
| `created_at` | timestamptz | |

UNIQUE constraint on `(comparison_id)` — one eval invocation per comparison for now (scoring all models in a single judge call). If per-model scoring is added later the constraint becomes `(comparison_id, result_id)`.

---

## 4. Options

### Option A — Rubric scoring, platform default judge (minimum viable)

The judge model receives the original prompt, all model outputs, and the `eval_criteria` string from the comparison. It returns a score per criterion per model in a structured JSON format. The judge model is always Claude Haiku (platform-hosted, no BYOK). The eval prompt is a hardcoded system prompt inside `score-outputs`.

**What changes:**
- `score-outputs` updated to produce structured `scores` jsonb matching the schema above.
- No schema changes beyond formalising the `scores` structure.
- No user configuration surface needed.

**Tradeoffs:**
- Fastest to ship. Zero user configuration required.
- Score quality is fixed — users cannot tune the judge prompt or model.
- Teams with specialised domains (legal, medical, code) cannot adapt the rubric.
- Vendor lock-in on Claude Haiku as judge.

---

### Option B — Custom eval model + custom eval prompt (recommended)

Users can specify which model runs evaluation (`eval_model_id`) and which prompt template it uses (`eval_prompt_version_id`). Both fall back to platform defaults when not set. The judge model is resolved via the existing `resolveProviderKey` path — BYOK works out of the box.

**What changes:**
- `eval_model_id` and `eval_prompt_version_id` added to `private.comparisons`.
- `score-outputs` reads these fields, resolves model config and prompt version, invokes the judge via `providers.ts`.
- `submit-comparison` and `run-tests` accept `evalModelId` and `evalPromptVersionId` in their request bodies.
- `private.eval_token_usage` table added for eval cost tracking.
- API view `api.my_eval_usage` added for dashboard display.
- SDK `RunTestsConfig` gains optional `evalModelId` and `evalPromptVersionId` fields.

**Tradeoffs:**
- Reuses every existing layer — model configs, BYOK, providers.ts, prompt versioning.
- Users can tune judge behaviour per use case without platform changes.
- A team running code generation evals can use a code-specialist model as judge.
- Slightly more surface area in the API and SDK.
- Users must seed a prompt version tagged `eval` to use custom prompts; there is a learning curve.

---

### Option C — External evaluator webhook

After all model outputs are collected, Lexio POSTs the outputs to a user-registered webhook URL and expects a scores payload back. The user runs whatever evaluation logic they choose — deterministic unit tests, regex matching, external APIs, human review queues, fine-tuned classifiers. The judge does not need to be an LLM.

**What changes:**
- New field `eval_webhook_id` on `private.comparisons`, FK → `private.webhooks`.
- `score-outputs` detects this field and dispatches via `deliver-webhook` instead of invoking an LLM.
- A new inbound edge function (`receive-eval-scores`) accepts the external system's POST with scores payload and writes it to `comparison_results.scores`.
- Webhook delivery and retry semantics follow the existing `deliver-webhook` + `webhook_deliveries` pattern.

**Tradeoffs:**
- Maximum flexibility — any evaluation logic, any language, any external system.
- Removes the LLM-as-judge constraint entirely; enables deterministic evals.
- Adds a synchronous external dependency in the result path — a slow or unavailable webhook delays score availability.
- Requires users to build and host an eval endpoint.
- Harder to debug and observe than an in-platform eval.
- Ships last — should not block Options A or B.

---

## 5. Recommended Delivery Order

| Phase | Scope |
|---|---|
| Phase 1 | Option A — structured rubric scoring with platform default judge. Formalise `scores` jsonb schema. Unblocks SDK `runTests` returning scored results. |
| Phase 2 | Option B — add `eval_model_id` + `eval_prompt_version_id` to comparisons. Full BYOK support for judge. `eval_token_usage` table. SDK fields. |
| Phase 3 | Option C — external evaluator webhook for teams with custom eval infrastructure. |

---

## 6. Eval Prompt Contract

Regardless of which option is used, the judge prompt must produce output matching this structure for `score-outputs` to parse reliably:

The prompt must instruct the judge to return a JSON object with a `results` array — one entry per model — each containing a `model_id` string, a `criteria` array of `{ name, score, max, reasoning }` objects, and an `overall` numeric score. The prompt must not instruct the judge to add any text outside the JSON object. The prompt must specify `max` for each criterion (default 5) so scores are comparable across runs with different judge models.

The platform default eval prompt is stored as a seeded prompt version tagged `eval` in the platform organisation's prompt library. It is not hardcoded in the edge function source.

---

## 7. Integration Points

| Component | Change required |
|---|---|
| `score-outputs` edge function | Read `eval_model_id` + `eval_prompt_version_id` from comparison row; invoke judge via `providers.ts`; write structured scores |
| `run-comparison` | Already publishes to `score-outputs` via QStash after last model finishes — no change to publish logic |
| `run-tests` (sync path) | Calls `score-outputs` inline after all results collected; passes eval config through |
| `submit-comparison` | Accept `evalModelId`, `evalPromptVersionId` in request body |
| `private.comparisons` | Add `eval_model_id`, `eval_prompt_version_id` columns (Option B) |
| `private.eval_token_usage` | New table for eval cost tracking (Option B) |
| TypeScript SDK `RunTestsConfig` | Add optional `evalModelId`, `evalPromptVersionId` fields (Option B) |
| Python SDK `RunTestsConfig` | Same (Option B) |
| Migration | One migration per phase |
