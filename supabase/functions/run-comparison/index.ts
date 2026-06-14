import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import { verifyQStashSignature, publish } from "../_shared/qstash.ts";
import * as redis from "../_shared/redis.ts";
import {
  invokeModel,
  resolveProviderKey,
  loadModelConfigs,
  idempotentIncr,
  type InvokeResult,
} from "../_shared/providers.ts";
import { detectPii, redactPii } from "../_shared/safety.ts";
import { validateVariables } from "../_shared/variables.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();
  if (!verifyQStashSignature(req)) return errorResponse("Unauthorized", 401);

  let comparison_id: string | undefined;
  let org_id_for_decr: string | undefined;
  try {
    let org_id: string;
    ({ comparison_id, org_id } = await req.json());
    org_id_for_decr = org_id;
    if (!comparison_id || !org_id) return errorResponse("Missing comparison_id or org_id");

    const db = serviceClient();
    const privateDb = db.schema("private" as never);

    // Load the comparison job
    // @ts-ignore
    const { data: comparison, error: cmpErr } = await privateDb
      .from("comparisons")
      .select("id, organisation_id, model_ids, raw_prompt_text, variable_values, prompt_version_id, status, created_by_api_key_id, created_by_user_id")
      .eq("id", comparison_id)
      .eq("organisation_id", org_id)
      .single();

    if (cmpErr || !comparison) return errorResponse("Comparison not found", 404);

    // If already complete or failed (prior successful run), return early — idempotent
    if (comparison.status === "complete" || comparison.status === "failed") {
      return jsonResponse({ comparison_id, status: comparison.status });
    }

    // Load org safety/storage policy
    // @ts-ignore
    const { data: org } = await privateDb
      .from("organisations")
      .select("pii_redaction_enabled, raw_output_storage_enabled, safety_policy_level")
      .eq("id", org_id)
      .single();

    const piiRedactionEnabled: boolean = org?.pii_redaction_enabled ?? false;
    const rawOutputStorageEnabled: boolean = org?.raw_output_storage_enabled ?? true;
    const safetyPolicyLevel: string = org?.safety_policy_level ?? "standard";

    // Mark running (safe to repeat — UPDATE is idempotent)
    // @ts-ignore
    await privateDb.from("comparisons").update({ status: "running" }).eq("id", comparison_id);

    // Resolve prompt text
    let systemPrompt: string | null = null;
    let userPrompt = comparison.raw_prompt_text ?? "";
    let promptVersionId: string | null = comparison.prompt_version_id ?? null;

    if (promptVersionId) {
      // @ts-ignore
      const { data: pv } = await privateDb
        .from("prompt_versions")
        .select("system_prompt, user_prompt_template, variables, model_hint, max_tokens, temperature")
        .eq("id", promptVersionId)
        .single();

      if (pv) {
        systemPrompt = pv.system_prompt ?? null;
        const { resolved, unresolved } = validateVariables(pv.user_prompt_template ?? "", comparison.variable_values ?? {});
        if (unresolved.length > 0) return errorResponse(`Unresolved template variables: ${unresolved.join(", ")}`, 400);
        userPrompt = resolved;
      }
    }

    // Apply PII redaction to prompt before sending to provider
    let promptPiiRedacted = false;
    if (piiRedactionEnabled) {
      const { redacted, hadPii } = redactPii(userPrompt);
      userPrompt = redacted;
      promptPiiRedacted = hadPii;
    }

    const activeModels = await loadModelConfigs(db);
    const modelsToRun = activeModels.filter((m) => (comparison.model_ids as string[]).includes(m.model_id));

    if (!modelsToRun.length) {
      // @ts-ignore
      await privateDb.from("comparisons").update({ status: "failed" }).eq("id", comparison_id);
      return errorResponse("No active models matched", 400);
    }

    // Process each model with full idempotency checkpointing
    const invocationResults: Array<{ modelId: string; resultId: string; status: string }> = [];

    for (const model of modelsToRun) {
      // ── Stage 1: Check if result already exists ──────────────────────────
      // @ts-ignore
      const { data: existingResult } = await privateDb
        .from("comparison_results")
        .select("id, output_text, input_tokens, output_tokens, cost_usd, accounting_done")
        .eq("comparison_id", comparison_id)
        .eq("model_id", model.model_id)
        .maybeSingle();

      let resultId: string;
      let inputTokens: number;
      let outputTokens: number;
      let costUsd: number;
      let invocationSource: "byok" | "platform";
      let resultStatus: string;

      if (existingResult?.output_text !== undefined && existingResult?.output_text !== null) {
        // Already have a valid result — skip provider call entirely
        resultId = existingResult.id;
        inputTokens = existingResult.input_tokens;
        outputTokens = existingResult.output_tokens;
        costUsd = existingResult.cost_usd;
        // Re-derive source for accounting without DB lookup (safe — accounting_done guards double-write)
        invocationSource = "platform"; // conservative; accounting_done check below prevents re-billing
        resultStatus = "existing";
      } else {
        // ── Invoke the provider ──────────────────────────────────────────
        let invokeRes: InvokeResult;
        let keySource: "byok" | "platform";
        let errorMessage: string | null = null;

        try {
          const { key, source } = await resolveProviderKey(model.provider, org_id, privateDb);
          keySource = source;
          // key is used immediately and never stored — GC'd after this block
          invokeRes = await invokeModel({
            model,
            systemPrompt,
            userPrompt,
            apiKey: key,
          });
          invocationSource = keySource;
        } catch (err) {
          // Provider call failed — write a failed result row so retry knows we tried
          errorMessage = (err as Error).message;
          invokeRes = { output: "", inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0, latencyMs: 0 };
          invocationSource = "platform";
        }

        inputTokens = invokeRes.inputTokens;
        outputTokens = invokeRes.outputTokens;
        costUsd = invokeRes.costUsd;
        resultStatus = errorMessage ? "failed" : "complete";

        // Determine safety status and output storage
        let safetyStatus: string | null = null;
        let outputPiiRedacted = false;
        let outputToStore = invokeRes.output;

        if (safetyPolicyLevel === "strict" && invokeRes.output) {
          const { hasPii } = detectPii(invokeRes.output);
          if (hasPii) safetyStatus = "flagged";
        }

        if (piiRedactionEnabled && invokeRes.output) {
          const { redacted, hadPii } = redactPii(invokeRes.output);
          outputToStore = redacted;
          outputPiiRedacted = hadPii;
        }

        const rawOutputStored = rawOutputStorageEnabled;
        if (!rawOutputStorageEnabled) {
          outputToStore = "[output redacted by org policy]";
        }

        // INSERT result — ON CONFLICT (comparison_id, model_id) means concurrent retries
        // that both passed the "existing?" check above will have one succeed and one fail.
        // Catch the conflict and fall through as if the row already existed.
        // @ts-ignore
        const { data: inserted, error: insertErr } = await privateDb
          .from("comparison_results")
          .insert({
            comparison_id,
            model_id: model.model_id,
            invocation_source: invocationSource,
            output_text: outputToStore,
            input_tokens: inputTokens,
            output_tokens: outputTokens,
            cost_usd: costUsd,
            latency_ms: invokeRes.latencyMs,
            error_message: errorMessage,
            accounting_done: false,
            safety_status: safetyStatus,
            pii_redacted: promptPiiRedacted || outputPiiRedacted,
            raw_output_stored: rawOutputStored,
          })
          .select("id")
          .maybeSingle();

        if (insertErr) {
          // Unique violation: another isolate wrote this result first — re-fetch
          if (insertErr.code === "23505") {
            // @ts-ignore
            const { data: raceResult } = await privateDb
              .from("comparison_results")
              .select("id, input_tokens, output_tokens, cost_usd, accounting_done")
              .eq("comparison_id", comparison_id)
              .eq("model_id", model.model_id)
              .single();
            resultId = raceResult.id;
            inputTokens = raceResult.input_tokens;
            outputTokens = raceResult.output_tokens;
            costUsd = raceResult.cost_usd;
          } else {
            // Real error — let QStash retry the whole job
            throw new Error(`Failed to write result for ${model.model_id}: ${insertErr.message}`);
          }
        } else {
          resultId = inserted!.id;
        }
        // pg_notify fires automatically via DB trigger on INSERT — Realtime update sent to frontend
      }

      // ── Stage 2: Token accounting (idempotent) ────────────────────────────
      // @ts-ignore
      const { data: resultForAccounting } = await privateDb
        .from("comparison_results")
        .select("accounting_done")
        .eq("id", resultId!)
        .single();

      if (!resultForAccounting?.accounting_done && inputTokens > 0) {
        // Write to token_usage — ON CONFLICT DO NOTHING prevents double-billing on retry
        // @ts-ignore
        await privateDb.from("token_usage").insert({
          organisation_id: org_id,
          api_key_id: comparison.created_by_api_key_id ?? null,
          user_id: comparison.created_by_user_id ?? null,
          prompt_version_id: promptVersionId,
          comparison_id,
          model_id: model.model_id,
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          cost_usd: costUsd,
        }, { onConflict: "comparison_id,model_id", ignoreDuplicates: true });

        // Idempotent Redis invocation counter via Lua done-marker
        const e = redis.env();
        const ym = new Date().toISOString().slice(0, 7).replace("-", "");
        try {
          await idempotentIncr(
            `lx:${e}:invocations:${org_id}:${ym}`,
            `lx:${e}:accounted:${resultId!}`,
            inputTokens + outputTokens,
          );
        } catch { /* non-fatal — Postgres is the billing source of truth */ }

        // Mark accounting done — all subsequent retries skip this block
        // @ts-ignore
        await privateDb.from("comparison_results")
          .update({ accounting_done: true })
          .eq("id", resultId!);
      }

      invocationResults.push({ modelId: model.model_id, resultId: resultId!, status: resultStatus! });

      // Kick off scoring for this result (non-blocking — QStash handles delivery)
      await publish("score-outputs", {
        result_id: resultId!,
        comparison_id,
        model_id: model.model_id,
      }, { retries: 3, deduplicationId: `score-${resultId!}` }).catch(() => {});
    }

    const anySucceeded = invocationResults.some((r) => r.status !== "failed");
    const finalStatus = anySucceeded ? "complete" : "failed";

    // @ts-ignore
    await privateDb.from("comparisons").update({
      status: finalStatus,
      completed_at: new Date().toISOString(),
    }).eq("id", comparison_id);

    // Trigger webhook delivery if org has active webhooks for comparison.complete
    await publish("deliver-webhook", {
      org_id,
      event_type: "comparison.complete",
      payload: { comparison_id, status: finalStatus },
    }, { retries: 3 }).catch(() => {});

    // Decrement the concurrent counter now that the job is complete.
    try {
      const e = redis.env();
      const concurrentKey = `lx:${e}:rl:${org_id}:concurrent`;
      const cur = parseInt((await redis.get(concurrentKey)) ?? "0");
      if (cur > 0) await redis.set(concurrentKey, String(cur - 1));
    } catch { /* non-fatal */ }

    return jsonResponse({ comparison_id, status: finalStatus, results: invocationResults });
  } catch (err) {
    console.error("[run-comparison] Fatal error:", (err as Error).message);
    if (comparison_id) {
      const db = serviceClient();
      await db.schema("private" as never)
        // @ts-ignore
        .from("comparisons")
        .update({ status: "failed", completed_at: new Date().toISOString() })
        .eq("id", comparison_id)
        .catch(() => {});
    }
    // Decrement the concurrent counter on error path as well.
    if (org_id_for_decr) {
      try {
        const e = redis.env();
        const concurrentKey = `lx:${e}:rl:${org_id_for_decr}:concurrent`;
        const cur = parseInt((await redis.get(concurrentKey)) ?? "0");
        if (cur > 0) await redis.set(concurrentKey, String(cur - 1));
      } catch { /* non-fatal */ }
    }
    return errorResponse((err as Error).message, 500);
  }
});
