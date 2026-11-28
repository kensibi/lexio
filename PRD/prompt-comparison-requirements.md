> **Status: original requirements, partly implemented.** Comparison runs, per-model token/cost reporting, LLM-as-judge scoring (via `eval_criteria`) and prompt suggestions (`/dashboard/suggestions/*`) exist. Details below may not match the shipped behaviour; the current implementation is described in [`docs/architecture.md`](../docs/architecture.md).

# Prompt Comparison & Suggestion — Requirements

## Purpose
Provide a feature that compares candidate prompts by evaluating their model outputs, identifies the best-performing prompt(s), and generates actionable improvement suggestions. Surface per-prompt token usage and estimated cost to users, capture metrics and feedback for continuous improvement, and provide safe, auditable, and rate-limited evaluation pipelines.

## Goals
- Allow users to compare multiple prompts for a given input/context and see objective and human-aligned evaluation metrics.
- Generate ranked, explainable prompt improvement suggestions that users can preview and apply.
- Show per-prompt token usage and estimated cost (broken down by prompt vs completion) in the compare UI.
- Record audit trails and telemetry for billing, acceptance metrics, and offline model tuning.
- Support synchronous fast-path comparisons and asynchronous heavy evaluations with consistent results.
- Ensure privacy-safe handling of user data and allow org-level control over storage and retention.

## Non-Goals
- This document does not prescribe implementation language, SDK calls, SQL schema definitions, or function signatures.
- It does not require any specific model provider; evaluation/generation may be provider-agnostic.
- It does not mandate a particular UI framework; only UX requirements are specified.

## Stakeholders
- Product: define UX and acceptance criteria.
- Backend engineers: implement evaluation pipelines, persistence, and pricing computation.
- Frontend engineers: implement comparison UI, suggestion flows, and feedback capture.
- Billing/Finance: validate cost calculations and revenue impact.
- Security/Compliance: validate PII handling, encryption, and retention policies.
- Observability: define SLOs, alerts, and reconciliation metrics.

## High-level Flow
1. User initiates a prompt comparison by submitting an input/context and two or more candidate prompts.
2. System evaluates each prompt by running the configured model(s) and computing a set of evaluation metrics.
3. System stores evaluation results and token usage estimates; it returns the ranked outputs and metrics to the frontend.
4. User may request improvement suggestions for a prompt; the system generates 1–3 suggestions with explanations.
5. User can preview and optionally apply a suggestion, re-run comparisons, or promote a suggestion into an A/B experiment.
6. User feedback and acceptance events are recorded to refine the composite scoring and suggestion quality.

## User Stories
- As a product user, I want to submit several prompt variants for the same input and see which produces the best output based on relevance and cost, so I can pick the best prompt.
- As a developer, I want the system to generate suggested prompt edits and explain why they improve results, so I can iterate faster.
- As a finance reviewer, I want token and cost information surfaced per-prompt, so I can monitor usage impact of prompt changes.
- As an operator, I want evaluations to be auditable and rate-limited, so we can prevent abuse and reconcile billing.
- As a privacy officer, I want PII detection and obfuscation applied before external calls and clear retention controls.

## Functional Requirements (behavioral)
- Accept comparison requests with: org context, input/context payload, list of candidate prompts, evaluation configuration (sync/async), and optional reference answer or human rated data.
- Produce model outputs for each candidate prompt and compute evaluation metrics including:
  - Relevance/semantic similarity to reference (where provided).
  - Informativeness and coverage (e.g., named-entity or keyword coverage).
  - Conciseness and token usage (prompt tokens, completion tokens, total tokens).
  - Safety flags or policy violations.
  - Composite score (weighted aggregate) and an explanation of component scores.
- Generate prompt improvement suggestions when requested. Each suggestion must include:
  - Suggestion text (the revised prompt).
  - A short reason/rationale describing the change and expected effect.
  - A confidence_score or qualitative label (e.g., high/medium/low).
- Return to the frontend, per-candidate:
  - The raw model output (subject to storage policy), evaluation metrics, token counts (prompt/completion/total), and estimated cost (display currency or cents).
- Support both synchronous fast-path evaluation (for small workloads, with p95 latency target) and asynchronous background evaluation for more expensive scoring strategies (embedding comparisons, multi-model ensembles).
- Enforce rate limits per org and per API key; support caching of evaluation results to avoid duplicate model calls for the same (org, input, prompt) fingerprint.
- Accept user feedback events (accept/reject/score) and link them to the evaluation record for retraining and metric adjustment.

## Data & Storage Requirements (conceptual)
- Persist evaluation records and suggestion records with enough metadata to:
  - Reproduce the evaluation (model version, model params, prompt and input hashes).
  - Support auditing and billing reconciliation (token counts, idempotency keys).
  - Aggregate metrics for acceptance rate and suggestion impact.
- Provide org-configurable retention periods and options to opt out of storing raw outputs.
- Ensure sensitive content handling: detect PII before sending to models; support redaction or encryption-at-rest for stored outputs based on org settings.

## Token Usage & Cost Requirements
- For every evaluation, compute and capture:
  - Prompt tokens consumed (tokens sent to the model).
  - Completion tokens produced (tokens from the model).
  - Total tokens.
  - Estimated cost calculated using the organization's pricing rates for prompt and completion tokens (rounded to an agreed unit).
- Include token counts and cost with the compare response and in persisted evaluation records.
- Provide a UI-visible breakdown per-candidate showing prompt tokens, completion tokens, and estimated cost, and allow sorting/filtering by cost.
- Add clear UX indicators for potentially expensive prompts (thresholds configurable per org).
- Ensure all token accounting uses the same tokenization rules as the chosen model provider to avoid discrepancies.

## Scoring & Evaluation Metrics
- Define a composite score per candidate derived from configurable weights of:
  - Relevance (semantic similarity to reference or expected pattern).
  - Conciseness (penalize excessive token usage).
  - Informativeness (coverage of expected facts or entities).
  - Safety (penalties for policy risk).
  - Human feedback signals (adjust weights over time).
- Scores should be explainable: each composite score must expose component contributions and a short textual explanation of why a candidate scored high or low.
- Allow orgs to override weights via configuration to reflect domain priorities (e.g., prioritize accuracy over cost).

## Suggestion Generation Requirements
- Suggestions must be generated using a stable template that describes:
  - The problem observed (why the original prompt underperformed).
  - Clear instructions for the desired behavior (length, style, constraints).
  - One or more concrete rewritten prompts with rationale.
- Provide at least one and up to three suggestions per request, ranked by confidence.
- Each suggestion must include an estimated impact on token usage and expected direction of composite score change (qualitative).
- Suggestions must be idempotent and reproducible given the same inputs and model versions.

## Frontend UX Requirements
- Compare View:
  - Side-by-side or stacked display for candidate outputs with the following visible per-candidate:
    - Composite score and component metric badges.
    - Prompt tokens, completion tokens, total tokens, and estimated cost.
    - Model name and model parameters used for the evaluation.
    - Safety indicator (pass/warning/blocked) with a short rationale.
  - Actions per candidate:
    - Request suggestions.
    - Apply suggestion (create a new candidate version or push into A/B test).
    - Rate / provide feedback (thumbs up/down and optional text).
- Suggestion Panel:
  - List generated suggestions with rationale and estimated token/cost change.
  - "Preview" and "Apply" controls.
  - Feedback controls for suggestion usefulness.
- Sorting / Filtering:
  - Allow sorting candidates by composite score, cost, token count, or safety risk.
  - Allow filtering to show only suggestions or only safe outputs.
- Indicators & Tooling:
  - Tooltips explaining token cost calculations and model parameters.
  - Visual highlight for high-cost candidates (color and/or icon).
  - Accessibility support and responsive design for mobile and desktop.
- Telemetry:
  - Record user interactions (view, request suggestion, apply, feedback) with minimal personally identifying data and link to evaluation records for analysis.

## API & Operational Requirements (behavioral, not prescriptive)
- All evaluation requests must be authenticated and authorized under the org context.
- Provide clear responses indicating whether the evaluation completed synchronously or is queued for async processing.
- Provide a way for clients to poll or subscribe for async completion notifications.
- The service should honor caching headers and support deduplication by request fingerprint to avoid duplicate billing.
- Include idempotency behavior for repeated submission of the same comparison request.

## Privacy & Security
- PII detection: identify common PII patterns and offer automatic redaction or explicit consent flow prior to sending external model calls.
- Data minimization: allow orgs to opt out of storing raw outputs; when disabled, only keep evaluation metadata and metrics.
- Access controls: ensure suggestion application and ability to view raw outputs are permissioned per role within an org.
- Encryption: encrypt sensitive stored outputs or token usage details when required by org policy.
- Auditability: all suggestion generation and application events must be recorded for auditing and dispute resolution.

## Rate Limiting, Quotas & Abuse Prevention
- Apply evaluation-specific rate limits and quotas per org and per API key, using existing quota enforcement mechanisms.
- Cache evaluation results to reduce repeated model calls for identical (org, input, prompt) pairs for a configurable TTL.
- Provide exponential backoff guidance to clients for retry handling and expose Retry-After headers where appropriate.
- Monitor for abuse patterns (mass evaluation submissions) and temporarily block or throttle offending clients.

## Observability, Metrics & SLOs
- Key metrics to emit:
  - Number of comparisons requested and completed.
  - Average and p95 latency for synchronous evaluations and for async end-to-end completion.
  - Token consumption by org and by feature.
  - Suggestion acceptance rate and downstream composite-score improvements.
  - Errors, policy-blocked outputs, and PII redactions.
- Suggested SLOs:
  - Synchronous evaluation p95 latency <= 1s for small inputs.
  - Async evaluation median completion time <= 30s.
  - Suggestion generation completion p95 <= 2s for fast mode or <= 30s for deep mode.
- Alerts:
  - Sudden spike in token consumption or costs for an org.
  - Increase in suggestion rejection rate or drop in acceptance rate after rollout.
  - Reconciliation divergence between evaluated token counts and billing records.

## Testing & Quality Assurance
- Unit and integration tests should cover:
  - Correct computation and reporting of token counts and cost estimation.
  - Deterministic composite scoring for synthetic inputs.
  - Suggestion generation reproducibility for fixed model versions and templates.
  - Rate-limiting and caching behavior.
  - Security paths: PII detection, redaction, and consent flows.
- Acceptance tests:
  - End-to-end flow from compare request to suggestion application, including feedback capture and metric updates.
  - Canary test to measure impact of applied suggestions on composite scores and token usage.
- Data-driven tests:
  - Use historical comparison outputs and human ratings to validate scoring alignment with human preferences.

## Rollout & Migration Plan (high level)
- Phase 1: Internal alpha — enable feature for internal users and engineering orgs with full auditing and restricted rate limits.
- Phase 2: Controlled canaries — enable for a subset of production orgs; monitor token usage, suggestion acceptance, and billing impact.
- Phase 3: Gradual rollout — increase org coverage with feature flags, track SLOs, and adjust default scoring weights.
- Phase 4: General availability — open to all orgs with documentation, pricing guidance, and SLAs.

## Acceptance Criteria
- The compare UI displays per-candidate token counts and estimated cost with correct breakdown and consistent values against sample model tokenization.
- Suggestion generation returns ranked suggestions with rationale and confidence, and applying a suggestion re-runs comparison producing recorded evaluation results.
- Evaluation records and suggestion events are persisted with metadata needed for audit and billing reconciliation.
- User feedback is collected and reflected in acceptance metrics; initial evidence of suggestion impact (composite-score improvement) is available after canary.
- SLOs for latency and reliability are met during canary rollout and monitored continuously.

## Risks & Mitigations
- Risk: Cost blowup from mass evaluations.
  - Mitigation: Strict per-org quotas, caching, and explicit high-cost warnings in UI.
- Risk: Privacy leaks via stored outputs.
  - Mitigation: Default to not storing raw outputs unless org opts in; apply PII detection and redaction.
- Risk: Suggestions degrade output quality.
  - Mitigation: A/B test suggestions, require positive acceptance rate before auto-applying broadly, provide rollback.
- Risk: Inconsistent token accounting leading to billing disputes.
  - Mitigation: Use provider-consistent tokenization, persist token counts and idempotency keys, provide reconciliation tools.

## Documentation & Support
- Provide user-facing docs explaining:
  - What the composite score measures and how weights are applied.
  - How token and cost estimates are computed and where to find org pricing.
  - Privacy controls and retention settings.
  - How to interpret safety flags and reasons for blocked suggestions.
- Provide developer docs describing the async vs sync evaluation modes, request fingerprints for caching, and how to consume suggestion feedback events.

## Next Steps
- Finalize weight defaults for composite scoring and expose org-level configuration options.
- Define retention policy options and privacy defaults.
- Prepare acceptance test plan and choose initial canary orgs.
- Implement the backend evaluation and suggestion pipelines and a minimal frontend compare view for the alpha phase.
