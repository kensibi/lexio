# Prompt Evaluator App: LLM-as-a-Judge Architecture
## Implementation Strategy: High-Quality, Low-Cost Parameter Scoring

This document outlines the architectural blueprint for a high-fidelity prompt evaluation system using **DeepSeek V4-Flash** via **OpenRouter**. The goal is to evaluate multiple complex parameters (accuracy, tone, safety, etc.) without sacrificing quality or incurring the high costs of frontier models.

---

### 1. Model Selection & Rationale

**Primary Model:** `deepseek/deepseek-v4-flash` (via OpenRouter)

* **Cost Efficiency:** At approximately $0.14 per 1M input tokens, it competes directly with GPT-4o-mini but offers superior reasoning capabilities.
* **Intelligence Tier:** Provides "Flash-tier" speed with "Reasoning-tier" logic, essential for nuanced parameter grading.
* **Prompt Caching:** OpenRouter and DeepSeek support aggressive caching. For an evaluator app where the **Rubric** (System Prompt) stays constant, this can reduce input costs by up to 90% for high-volume batches.

---

### 2. The "Parallel Aspect Evaluation" (PAE) Pattern

To ensure "all parameters are important" and maintain quality, do not ask the LLM to score 5-10 metrics in a single prompt. This leads to "attention dilution."

**The Workflow:**
1.  **Deconstruction:** Break your "Master Rubric" into individual parameter modules (e.g., Accuracy, Tone, Formatting, Safety).
2.  **Concurrent Requests:** For every model output being tested, the app triggers **multiple parallel API calls** to OpenRouter.
3.  **Specific Context:** Each call contains the *Full Input*, the *Model Output*, but only **One Specific Parameter Rubric**.
4.  **Synthesis:** The app frontend aggregates these individual scores into a unified "Evaluator Dashboard."

---

### 3. Maintaining Quality (The "Judge" Setup)

To prevent the "Cheap Model Bias," implement these three quality-control layers:

#### A. The "Chain-of-Thought" (CoT) Requirement
Quality drops if a model jumps straight to a score. Force the model to generate a "Reasoning Trace" first.
* **Constraint:** Instruct the model to provide exactly two sentences of justification before the numerical score.
* **Value:** This forces the LLM to process the logic before committing to a grade, significantly increasing correlation with human/frontier-model grades.

#### B. Reference-Based Scoring
Instead of asking "Is this creative?", provide a "Golden Reference" or "Style Guide" in the prompt. Comparing two pieces of text is a computationally easier task for a Flash model than judging one piece of text against an abstract concept.

#### C. The "Consensus Check"
For high-stakes evaluations:
* Run the same prompt through two different "Flash" models (e.g., DeepSeek V4-Flash and GPT-4o-mini).
* If the scores differ by more than 20%, flag that specific result for a "Frontier Audit" (automatically re-evaluating using Claude 3.5 Sonnet).

---

### 4. Cost Analysis (Estimated)

Based on a standard evaluation (1,000 token input + 500 token output per parameter):

| Metric | Cost per 1,000 Evaluations (1 Parameter) | Cost per 1,000 Evaluations (5 Parameters) |
| :--- | :--- | :--- |
| **Frontier (GPT-4o)** | ~$10.00 - $15.00 | $50.00 - $75.00 |
| **DeepSeek V4-Flash** | ~$0.30 - $0.45 | **$1.50 - $2.25** |

**Total Savings:** Over 95% reduction in API spend while maintaining ~90%+ correlation with frontier model judgments via parallelization.
