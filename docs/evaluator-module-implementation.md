# Evaluator Module — Technical Implementation Document

**Version:** 2.0  
**Date:** 2026-06-14  
**Status:** Production — deployed and verified  
**Scope:** Self-hosted LLM-as-a-Judge evaluator running `phi3.5` on Oracle VM via Ollama

---

## 1. Context

The evaluator is fully implemented and running in production. `score-outputs` uses a self-hosted `phi3.5` model via Ollama on an Oracle VM, gated by `OLLAMA_ENABLED=true`. It issues one LLM call per eval criterion (Parallel Aspect Evaluation), with an optional GPT-4o-mini consensus pass if primary scores diverge. Results are written to `private.comparison_results.scores` (jsonb) and `composite_score` (float, 0–1 scale). Eval token usage is tracked in `private.eval_token_usage`.

**Deployed infrastructure:**
- Oracle VM: `ubuntu@79.72.81.249`, SSH key `~/.ssh/id_rsa`
- Model: `phi3.5` served via Ollama
- Proxy: Nginx on port 443, self-signed TLS cert (CA:FALSE, extendedKeyUsage=serverAuth)
- Auth: Bearer token in `Authorization` header
- TLS trust: cert PEM in `OLLAMA_CA_CERT` Supabase secret → `Deno.createHttpClient({ caCerts: [caCert] })`
- Judge prompt: seeded at slug `evaluator-criterion-judge`, fetched via `sdk-fetch-prompt` on each invocation

---

## 2. Architecture Overview

```
run-comparison / run-tests
        │
        ▼ (QStash)
 score-outputs (edge function)
        │
        ▼
 providers.ts → invokeModel()
        │
        ▼
 Self-hosted judge endpoint
 (OpenAI-compatible REST API)
        │
        ▼
 private.comparison_results.scores  (jsonb)
 private.eval_token_usage           (new table)
```

`providers.ts` is endpoint-agnostic. Any self-hosted model that exposes an OpenAI-compatible `/v1/chat/completions` endpoint slots in as a `ModelConfig` row with `request_format: "openai_chat"` — no changes to the invocation layer.

---

## 3. Model Options

### 3.1 Phi-3.5 Mini Instruct (3.8B) — Recommended

| Property | Value |
|---|---|
| Parameters | 3.8B |
| Context window | 128K tokens |
| Structured output | Strong — follows JSON schema reliably |
| MBP training | Yes — fits in 8 GB unified memory after 4-bit quant |
| Inference speed (M3 Pro) | ~40 tok/s at Q4 |
| License | MIT |

Best balance of quality, size, and instruction-following for rubric scoring. Small enough to run cheaply on shared GPU instances. MIT licence allows commercial use.

---

### 3.2 Llama 3.1 8B Instruct

| Property | Value |
|---|---|
| Parameters | 8B |
| Context window | 128K tokens |
| Structured output | Good — needs explicit JSON mode prompt |
| MBP training | Yes — Q4 fits in 16 GB; Q8 needs 32 GB |
| Inference speed (M3 Pro) | ~25 tok/s at Q4 |
| License | Llama 3 Community (commercial use allowed under 700M MAU cap) |

Higher quality than Phi-3.5 Mini on complex reasoning tasks. Preferred if eval prompts include multi-step rubric reasoning. Slower and costs more to serve.

---

### 3.3 Qwen2.5 7B Instruct

| Property | Value |
|---|---|
| Parameters | 7B |
| Context window | 128K tokens |
| Structured output | Excellent — native JSON mode |
| MBP training | Yes — Q4 fits in 8 GB |
| Inference speed (M3 Pro) | ~28 tok/s at Q4 |
| License | Apache 2.0 |

Strong JSON mode adherence. Good choice if score parsing reliability is the primary concern. Apache 2.0 gives the most permissive commercial rights.

---

### 3.4 Gemma 2 2B Instruct

| Property | Value |
|---|---|
| Parameters | 2B |
| Context window | 8K tokens |
| Structured output | Moderate |
| MBP training | Yes — fastest, fits in 4 GB |
| Inference speed (M3 Pro) | ~80 tok/s at Q4 |
| License | Gemma Terms of Use (commercial allowed) |

Context window is the limiting factor — cannot score multiple long model outputs in a single call. Only viable if scoring is broken into per-result calls. Not recommended for the target architecture.

---

### Summary

| Model | Size | JSON reliability | MBP training | Rec. deploy size | Cost/1M tokens (est.) |
|---|---|---|---|---|---|
| **Phi-3.5 Mini** | 3.8B | High | Easy | 1× A10G | ~$0.08 |
| Llama 3.1 8B | 8B | Good | Moderate | 1× A10G | ~$0.15 |
| Qwen2.5 7B | 7B | Very high | Moderate | 1× A10G | ~$0.12 |
| Gemma 2 2B | 2B | Moderate | Trivial | 1× T4 | ~$0.04 |

**Recommendation: Phi-3.5 Mini** for MVP. Upgrade to Qwen2.5 7B if JSON parse failures exceed 2% in production.

---

## 4. Training on MacBook Pro

### 4.1 Toolchain

Use **MLX** (Apple's ML framework for Apple Silicon). It runs natively on the Neural Engine and unified memory — no CUDA required, no data leaves the machine.

```
mlx-lm          — fine-tuning and inference with MLX
mlx_lm.lora     — LoRA adapter training
Ollama          — local serving during development and testing
```

Install:

```bash
pip install mlx-lm
brew install ollama
```

### 4.2 Fine-Tuning Approach — LoRA on Eval Preference Data

Full fine-tuning is not necessary. LoRA (Low-Rank Adaptation) updates a small set of adapter weights while keeping the base model frozen. The adapter can be merged back or loaded at serve time.

**Training data format** (`data/train.jsonl`):

```jsonl
{"messages": [
  {"role": "system", "content": "<eval system prompt>"},
  {"role": "user", "content": "<prompt>\n\n<model outputs>"},
  {"role": "assistant", "content": "{\"results\": [{\"model_id\": \"...\", \"criteria\": [...], \"overall\": 4.2}]}"}
]}
```

Each row is one comparison — the prompt, all model outputs concatenated, and the expected structured JSON scores as the assistant turn.

**Dataset size:** 200–500 examples is sufficient for LoRA on a task this constrained. Generate synthetic examples from existing `comparison_results` rows with human-verified scores, or bootstrap with Claude-generated labels for the first iteration.

### 4.3 Training Command

```bash
mlx_lm.lora \
  --model microsoft/Phi-3.5-mini-instruct \
  --train \
  --data ./data \
  --iters 1000 \
  --batch-size 4 \
  --lora-layers 16 \
  --learning-rate 1e-5 \
  --val-batches 25 \
  --save-every 100 \
  --adapter-path ./adapters/phi35-eval-v1
```

Approximate wall time on M3 Pro (18 GB): ~90 minutes for 1000 iterations at batch size 4.

### 4.4 Evaluation

After training, test structured output compliance:

```bash
mlx_lm.generate \
  --model microsoft/Phi-3.5-mini-instruct \
  --adapter-path ./adapters/phi35-eval-v1 \
  --prompt "<test prompt>" \
  --max-tokens 512
```

Target metrics before deploying:
- JSON parse success rate ≥ 98%
- Score distribution within 0.5 of human labels on held-out set
- All `model_id` fields correctly echoed from input

### 4.5 Export for Serving

Merge the LoRA adapter into the base weights for serving:

```bash
mlx_lm.fuse \
  --model microsoft/Phi-3.5-mini-instruct \
  --adapter-path ./adapters/phi35-eval-v1 \
  --save-path ./models/phi35-eval-v1-merged \
  --de-quantize
```

Convert to GGUF for Ollama or llama.cpp serving:

```bash
python convert_hf_to_gguf.py ./models/phi35-eval-v1-merged --outtype q4_k_m
```

---

## 5. Deployment Options

The judge model must be reachable from Supabase Edge Functions (Deno, Deno Deploy region: US-East by default). It must expose an OpenAI-compatible `/v1/chat/completions` endpoint.

### 5.1 Fly.io GPU Machines — Recommended

| Property | Value |
|---|---|
| GPU | A10G (24 GB VRAM) |
| Pricing | ~$0.60/hr, billed per second |
| Cold start | ~8s (machine suspend → resume) |
| Network | Low latency from Supabase Edge (both US-East) |
| Autoscale | Yes — scale to zero when idle |

Deploy Ollama or llama.cpp server as a Docker container. Fly machines suspend automatically after idle timeout and resume on request. For an eval workload that runs asynchronously (QStash-queued), the cold start is acceptable.

```toml
# fly.toml
[build]
  image = "ollama/ollama:latest"

[[vm]]
  size = "a10g-shared"
  memory = "16gb"

[http_service]
  internal_port = 11434
  auto_stop_machines = "suspend"
  auto_start_machines = true
  min_machines_running = 0
```

Monthly cost estimate: At 10K eval invocations/month, ~30 minutes of active GPU time → **~$18/month**.

---

### 5.2 Modal (Serverless GPU)

| Property | Value |
|---|---|
| GPU | A10G or T4 on demand |
| Pricing | A10G: $0.59/hr, T4: $0.164/hr, billed per second |
| Cold start | 10–20s (container startup) |
| Deployment | Python function, no infra config |
| Free tier | $30/month free credits |

Modal is fully serverless — no machine management. Deploy a Python function that loads the model from a volume and serves completions. Better developer experience than Fly for infrequent workloads; cold starts are longer.

```python
# modal_judge.py
import modal

app = modal.App("lexio-judge")
vol = modal.Volume.from_name("judge-model-weights")

@app.function(gpu="a10g", volumes={"/models": vol}, keep_warm=0)
@modal.web_endpoint(method="POST")
def complete(body: dict):
    # llama_cpp or transformers inference
    ...
```

Monthly cost estimate: Same 30 min active time on T4 → **~$5/month** (T4 sufficient for Phi-3.5 Mini Q4).

---

### 5.3 RunPod (Dedicated Pod or Serverless)

| Property | Value |
|---|---|
| GPU | RTX 3090, A40, A100 (spot available) |
| Pricing | RTX 3090: ~$0.22/hr spot, $0.34/hr on-demand |
| Serverless | Yes — RunPod Serverless scales to zero |
| Cold start | 15–30s serverless; 0s dedicated |
| Network | Variable — depends on pod region |

Cheapest GPU option for sustained workloads. Serverless endpoint works the same way as Modal. On-demand RTX 3090 is sufficient for Phi-3.5 Mini and costs ~$165/month for always-on (unnecessary for async eval).

Monthly cost estimate (serverless): **~$3–8/month** at low eval volume.

---

### 5.4 Hetzner VPS + CPU Inference

| Property | Value |
|---|---|
| Hardware | CCX13 (2 vCPU, 8 GB RAM) — €4.15/month |
| Inference | llama.cpp CPU mode, Q4_K_M |
| Speed | Phi-3.5 Mini: ~6–8 tok/s |
| Latency | ~15–20s per eval call |
| Cold start | None — always on |

Cheapest option by far. Viable because `score-outputs` runs async via QStash — 15–20s latency is not user-facing. Deploy Ollama on the VPS. The eval prompt should request concise reasoning to keep output tokens low.

Monthly cost: **~€4/month flat** regardless of volume. Best option if eval volume is unpredictable or spiky.

---

### 5.5 Option Comparison

| Option | Monthly cost (10K evals) | Cold start | Ops overhead | Recommended for |
|---|---|---|---|---|
| **Fly.io A10G** | ~$18 | ~8s | Low | Balanced — easy deploy, good latency |
| Modal A10G | ~$5 | ~15s | Very low | Serverless-first teams |
| RunPod Serverless | ~$3–8 | ~20s | Low | Cost-minimising |
| **Hetzner CPU** | ~€4 flat | None | Low | Predictable low cost, async-only |
| Modal T4 | ~$3 | ~15s | Very low | Budget with moderate quality |

**Recommendation:** Start with **Hetzner CCX13 + Ollama** for MVP (lowest cost, zero autoscale risk). Migrate to **Fly.io GPU** if eval latency becomes a product concern or volume exceeds 50K/month.

---

## 6. Integration Changes Required

### 6.1 `private.model_configurations` — new row

```sql
INSERT INTO private.model_configurations (
  model_id, provider, display_name,
  invocation_url, auth_header_name, auth_header_prefix,
  request_format,
  response_output_path,
  response_input_tokens_path,
  response_output_tokens_path,
  input_cost_per_1k, output_cost_per_1k,
  context_window, max_output_tokens,
  supports_system_prompt, is_active
) VALUES (
  'phi35-eval-v1',
  'self-hosted',
  'Phi-3.5 Mini Eval (self-hosted)',
  'https://<your-host>/v1/chat/completions',
  'Authorization', 'Bearer',
  'openai_chat',
  'choices.0.message.content',
  'usage.prompt_tokens',
  'usage.completion_tokens',
  0, 0,
  131072, 512,
  true, true
);
```

Set `input_cost_per_1k` and `output_cost_per_1k` to `0` — self-hosted, no per-token API cost. The `eval_token_usage` table still records token counts for capacity planning.

### 6.2 `providers.ts` — allow keyless self-hosted provider

Add `"self-hosted"` to `PLATFORM_KEY_MAP` pointing to an optional env var. If the env var is unset and no BYOK row exists, return an empty string (unauthenticated endpoint):

```typescript
const PLATFORM_KEY_MAP: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  "self-hosted": "SELF_HOSTED_JUDGE_API_KEY", // optional — empty string if not set
};

// In resolveProviderKey, after the BYOK check:
const envVar = PLATFORM_KEY_MAP[provider];
const platformKey = envVar ? (Deno.env.get(envVar) ?? "") : undefined;
if (platformKey === undefined) throw new Error(`No API key available for provider: ${provider}`);
return { key: platformKey, source: "platform" };
```

### 6.3 `score-outputs` — rewrite

Replace the `scoreWithHaiku` implementation with `invokeModel` from `providers.ts`. Key changes:

- Single judge call scoring all model outputs together (not one call per criterion)
- Judge prompt instructs the model to return the PRD-specified JSON schema
- Parse and validate the JSON response; fall back gracefully on parse failure
- Write structured `scores` jsonb matching:
  ```json
  {
    "criteria": [{"name": "accuracy", "score": 4, "max": 5, "reasoning": "..."}],
    "overall": 4.0,
    "eval_model_id": "phi35-eval-v1",
    "eval_latency_ms": 2100,
    "eval_cost_usd": 0
  }
  ```
- Insert a row into `private.eval_token_usage` after each successful invocation
- Honour `eval_model_id` from the `comparisons` row; fall back to `DEFAULT_EVAL_MODEL_ID` env var

### 6.4 Migration

```sql
-- Phase 1: eval_token_usage table
CREATE TABLE private.eval_token_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES private.organisations(id),
  comparison_id uuid NOT NULL REFERENCES private.comparisons(id),
  model_id varchar(100) NOT NULL,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cost_usd numeric(12,8) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (comparison_id)
);

-- Phase 2: eval model config on comparisons
ALTER TABLE private.comparisons
  ADD COLUMN eval_model_id varchar(100) REFERENCES private.model_configurations(model_id),
  ADD COLUMN eval_prompt_version_id uuid REFERENCES private.prompt_versions(id);
```

---

## 7. Eval Prompt Contract

The judge system prompt must instruct the model to return **only** a JSON object, no surrounding text. Required structure:

```
You are an impartial evaluator. Score each model's output against the provided criteria.
Return ONLY a JSON object with this exact structure:
{
  "results": [
    {
      "model_id": "<echoed from input>",
      "criteria": [
        {"name": "<criterion>", "score": <integer 1–5>, "max": 5, "reasoning": "<one sentence>"}
      ],
      "overall": <float, mean of criteria scores>
    }
  ]
}
Do not include any text before or after the JSON object.
```

The platform default eval prompt is seeded as a `prompt_versions` row tagged `eval` in the platform organisation's library. It is not hardcoded in `score-outputs`.

---

## 8. Rollout Plan

| Phase | Deliverable | Depends on |
|---|---|---|
| 1 | Train Phi-3.5 Mini on MBP, validate JSON compliance | Dataset collection |
| 2 | Deploy to Hetzner + Ollama, smoke test via curl | Phase 1 |
| 3 | Add `self-hosted` row to `model_configurations`, update `providers.ts` | Phase 2 |
| 4 | Rewrite `score-outputs` to use `invokeModel`, add `eval_token_usage` writes | Phase 3 |
| 5 | Run migration, set `DEFAULT_EVAL_MODEL_ID=phi35-eval-v1` in Supabase env | Phase 4 |
| 6 | Shadow mode: run self-hosted eval in parallel with Haiku, compare scores | Phase 5 |
| 7 | Cut over — remove Haiku fallback | Phase 6 pass rate ≥ 98% |
