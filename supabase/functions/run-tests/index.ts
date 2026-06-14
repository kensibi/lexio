import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { resolveAuthContext, resolveApiKeyContext, serviceClient } from "../_shared/auth.ts";
import { checkRateLimit } from "../_shared/rate-limit.ts";
import { publish } from "../_shared/qstash.ts";
import * as redis from "../_shared/redis.ts";
import { PLAN_DEFAULTS, Plan } from "../_shared/plan-defaults.ts";
import { validateVariables } from "../_shared/variables.ts";
import {
  invokeModel,
  resolveProviderKey,
  loadModelConfigs,
  idempotentIncr,
} from "../_shared/providers.ts";

const SYNC_INVOCATION_LIMIT = 4;

interface PromptEntry {
  slug?: string;
  prompt_version_id?: string;
  tag?: string;
  version?: number;
  variables?: Record<string, string>;
}

interface RunTestsBody {
  prompts: PromptEntry[];
  models: string[];
  evaluator?: boolean;
  reference_answer?: string;
  async?: boolean;
  idempotency_key?: string;
  max_estimated_cost_usd?: number;
  byok_keys?: Record<string, string>;
}

interface ResolvedPrompt {
  entry: PromptEntry;
  promptVersionId: string;
  systemPrompt: string | null;
  userPromptTemplate: string;
  maxTokens: number | null;
  temperature: number | null;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();

  try {
    let orgId: string;
    let internalUserId: string | null = null;
    let apiKeyId: string | null = null;

    const apiKeyHeader = req.headers.get("x-api-key");
    const authHeader = req.headers.get("Authorization") ?? "";

    if (apiKeyHeader || authHeader.startsWith("Bearer lx_")) {
      const kCtx = await resolveApiKeyContext(req);
      orgId = kCtx.orgId;
      apiKeyId = kCtx.apiKeyId;
      if (!kCtx.scopes.includes("write")) return errorResponse("API key missing write scope", 403);
    } else {
      const ctx = await resolveAuthContext(req);
      if (!["owner", "admin"].includes(ctx.role)) {
        return errorResponse("Insufficient permissions", 403);
      }
      orgId = ctx.orgId;
      const db = serviceClient();
      // @ts-ignore
      const { data: u } = await db.schema("private" as never).from("users")
        .select("id").eq("supabase_auth_id", ctx.userId).single();
      internalUserId = u?.id ?? null;
    }

    const body: RunTestsBody = await req.json();
    const { prompts, models, evaluator = false, reference_answer, max_estimated_cost_usd, byok_keys } = body;

    if (!prompts?.length) return errorResponse("prompts array required");
    if (!models?.length) return errorResponse("models array required");

    const rl = await checkRateLimit(orgId);
    if (!rl.allowed) {
      return jsonResponse({ error: "Rate limit exceeded" }, 429, {
        "X-RateLimit-Limit": String(rl.limit),
        "X-RateLimit-Remaining": "0",
      });
    }

    const db = serviceClient();
    const privateDb = db.schema("private" as never);

    // @ts-ignore
    const { data: org } = await privateDb.from("organisations")
      .select("plan, monthly_token_limit, token_overage_hard_cap")
      .eq("id", orgId)
      .single();

    const plan = (org?.plan ?? "free") as Plan;
    const planDefaults = PLAN_DEFAULTS[plan];
    const e = redis.env();

    if (models.length > planDefaults.modelsPerComparison) {
      return errorResponse(
        `Plan ${plan} allows up to ${planDefaults.modelsPerComparison} models per comparison. Requested: ${models.length}`,
        403,
      );
    }

    const quotaKey = `lx:${e}:quota:${orgId}`;
    let remainingTokens: number | null = null;
    try {
      const snap = await redis.get(quotaKey);
      if (snap) remainingTokens = parseInt(snap);
    } catch { /* fall open */ }

    if (remainingTokens !== null && remainingTokens <= 0 && org?.token_overage_hard_cap) {
      return errorResponse("Monthly token quota exceeded. Upgrade plan or wait for reset.", 402);
    }

    // ── Resolve prompt versions ──────────────────────────────────────────────
    const resolvedPrompts: ResolvedPrompt[] = [];

    for (const entry of prompts) {
      let pvRow: {
        id: string;
        system_prompt: string | null;
        user_prompt_template: string;
        max_tokens: number | null;
        temperature: number | null;
      } | null = null;

      if (entry.prompt_version_id) {
        // @ts-ignore
        const { data } = await privateDb.from("prompt_versions")
          .select("id, system_prompt, user_prompt_template, variables, max_tokens, temperature")
          .eq("id", entry.prompt_version_id)
          .single();
        pvRow = data;
      } else if (entry.slug) {
        // @ts-ignore
        const { data: prompt } = await privateDb.from("prompts")
          .select("id")
          .eq("organisation_id", orgId)
          .eq("slug", entry.slug)
          .is("deleted_at", null)
          .single();

        if (prompt) {
          let pvQuery = (privateDb as ReturnType<typeof db.schema>)
            .from("prompt_versions")
            .select("id, system_prompt, user_prompt_template, variables, max_tokens, temperature")
            .eq("prompt_id", prompt.id);

          if (entry.version !== undefined) {
            // @ts-ignore
            pvQuery = pvQuery.eq("version_number", entry.version);
          } else if (entry.tag) {
            // @ts-ignore
            pvQuery = pvQuery.eq("label", entry.tag);
          } else {
            // @ts-ignore
            pvQuery = pvQuery.eq("is_stable", true);
          }

          // @ts-ignore
          const { data } = await pvQuery.maybeSingle();
          pvRow = data;
        }
      }

      if (!pvRow) {
        return errorResponse(
          `Prompt not found: ${entry.prompt_version_id ?? entry.slug ?? "unknown"}`,
          404,
        );
      }

      const { resolved: userPrompt, unresolved, missingRequired } = validateVariables(
        pvRow.user_prompt_template,
        entry.variables ?? {},
        Array.isArray(pvRow.variables)
          ? pvRow.variables.filter((v: { required?: boolean }) => v.required).map((v: { name: string }) => v.name)
          : Object.entries(pvRow.variables ?? {}).filter(([, v]) => (v as { required?: boolean })?.required).map(([k]) => k),
      );
      if (missingRequired.length > 0) return errorResponse(`Missing required variables: ${missingRequired.join(", ")}`, 400);
      if (unresolved.length > 0) return errorResponse(`Unresolved template variables: ${unresolved.join(", ")}`, 400);

      resolvedPrompts.push({
        entry,
        promptVersionId: pvRow.id,
        systemPrompt: pvRow.system_prompt ?? null,
        userPromptTemplate: userPrompt,
        maxTokens: pvRow.max_tokens ?? null,
        temperature: pvRow.temperature ?? null,
      });
    }

    const totalInvocations = resolvedPrompts.length * models.length;
    const forceAsync = totalInvocations > SYNC_INVOCATION_LIMIT || body.async;

    // ── Create test_run record ───────────────────────────────────────────────
    // @ts-ignore
    const { data: testRun, error: trErr } = await privateDb.from("test_runs").insert({
      organisation_id: orgId,
      created_by_user_id: internalUserId,
      created_by_api_key_id: apiKeyId,
      status: "pending",
      model_ids: models,
      comparison_ids: [],
    }).select("id").single();

    if (trErr) return errorResponse(trErr.message, 500);
    const runId: string = testRun.id;

    // ── Create one comparison per prompt ─────────────────────────────────────
    const comparisonIds: string[] = [];

    for (const rp of resolvedPrompts) {
      // @ts-ignore
      const { data: cmp, error: cmpErr } = await privateDb.from("comparisons").insert({
        organisation_id: orgId,
        created_by_user_id: internalUserId,
        created_by_api_key_id: apiKeyId,
        prompt_version_id: rp.promptVersionId,
        raw_prompt_text: null,
        variable_values: rp.entry.variables ?? {},
        model_ids: models,
        eval_criteria: evaluator ? [{ name: "composite", weight: 1, description: reference_answer ?? "" }] : [],
        status: "pending",
      }).select("id").single();

      if (cmpErr) return errorResponse(cmpErr.message, 500);
      comparisonIds.push(cmp.id);
    }

    // Update test_run with all comparison IDs
    // @ts-ignore
    await privateDb.from("test_runs").update({ comparison_ids: comparisonIds }).eq("id", runId);

    // ── Async path ────────────────────────────────────────────────────────────
    if (forceAsync) {
      for (const comparisonId of comparisonIds) {
        await publish("run-comparison", {
          comparison_id: comparisonId,
          org_id: orgId,
        }, {
          deduplicationId: body.idempotency_key ? `${body.idempotency_key}:${comparisonId}` : comparisonId,
          retries: 3,
        });
      }

      return jsonResponse({ run_id: runId, comparison_ids: comparisonIds, status: "pending" }, 202);
    }

    // ── Sync path (≤ SYNC_INVOCATION_LIMIT total invocations) ────────────────
    const activeModels = await loadModelConfigs(db);
    const modelsToRun = activeModels.filter((m) => models.includes(m.model_id));

    if (!modelsToRun.length) return errorResponse("No active models matched the requested model IDs", 400);

    // Mark comparisons running
    for (const comparisonId of comparisonIds) {
      // @ts-ignore
      await privateDb.from("comparisons").update({ status: "running" }).eq("id", comparisonId);
    }
    // @ts-ignore
    await privateDb.from("test_runs").update({ status: "running" }).eq("id", runId);

    const syncResults = [];
    let estimatedCostSoFar = 0;

    for (let i = 0; i < resolvedPrompts.length; i++) {
      const rp = resolvedPrompts[i];
      const comparisonId = comparisonIds[i];

      for (const model of modelsToRun) {
        // @ts-ignore
        const { data: existing } = await privateDb.from("comparison_results")
          .select("id, output_text, input_tokens, output_tokens, cost_usd, accounting_done")
          .eq("comparison_id", comparisonId)
          .eq("model_id", model.model_id)
          .maybeSingle();

        let resultId: string;
        let output: string;
        let inputTokens: number;
        let outputTokens: number;
        let costUsd: number;
        let latencyMs: number;
        let invocationSource: "byok" | "platform";

        if (existing?.output_text != null) {
          resultId = existing.id;
          output = existing.output_text;
          inputTokens = existing.input_tokens;
          outputTokens = existing.output_tokens;
          costUsd = existing.cost_usd;
          latencyMs = 0;
          invocationSource = "platform";
        } else {
          const inlineKey = byok_keys?.[model.provider];
          const { key, source } = inlineKey
            ? { key: inlineKey, source: "byok" as const }
            : await resolveProviderKey(model.provider, orgId, privateDb);
          invocationSource = source;

          const invokeRes = await invokeModel({
            model,
            systemPrompt: rp.systemPrompt,
            userPrompt: rp.userPromptTemplate,
            maxTokens: rp.maxTokens ?? undefined,
            temperature: rp.temperature ?? undefined,
            apiKey: key,
          });

          output = invokeRes.output;
          inputTokens = invokeRes.inputTokens;
          outputTokens = invokeRes.outputTokens;
          costUsd = invokeRes.costUsd;
          latencyMs = invokeRes.latencyMs;
          estimatedCostSoFar += costUsd;

          if (max_estimated_cost_usd !== undefined && estimatedCostSoFar > max_estimated_cost_usd) {
            for (const cid of comparisonIds) {
              // @ts-ignore
              await privateDb.from("comparisons").update({ status: "failed" }).eq("id", cid);
            }
            // @ts-ignore
            await privateDb.from("test_runs").update({ status: "failed" }).eq("id", runId);
            return errorResponse(
              `Aborted: estimated cost $${estimatedCostSoFar.toFixed(6)} exceeded max_estimated_cost_usd $${max_estimated_cost_usd}`,
              402,
            );
          }

          // @ts-ignore
          const { data: inserted, error: insErr } = await privateDb.from("comparison_results").insert({
            comparison_id: comparisonId,
            model_id: model.model_id,
            invocation_source: invocationSource,
            output_text: output,
            input_tokens: inputTokens,
            output_tokens: outputTokens,
            cost_usd: costUsd,
            latency_ms: latencyMs,
            accounting_done: false,
          }).select("id").maybeSingle();

          if (insErr?.code === "23505") {
            // @ts-ignore
            const { data: raceRow } = await privateDb.from("comparison_results")
              .select("id").eq("comparison_id", comparisonId).eq("model_id", model.model_id).single();
            resultId = raceRow.id;
          } else if (insErr) {
            throw new Error(`Failed to write result: ${insErr.message}`);
          } else {
            resultId = inserted!.id;
          }
        }

        // Stage 2: accounting
        // @ts-ignore
        const { data: resRow } = await privateDb.from("comparison_results")
          .select("accounting_done").eq("id", resultId!).single();

        if (!resRow?.accounting_done && inputTokens > 0) {
          // @ts-ignore
          await privateDb.from("token_usage").upsert({
            organisation_id: orgId,
            api_key_id: apiKeyId,
            user_id: internalUserId,
            prompt_version_id: rp.promptVersionId,
            comparison_id: comparisonId,
            model_id: model.model_id,
            input_tokens: inputTokens,
            output_tokens: outputTokens,
            cost_usd: costUsd,
          }, { onConflict: "comparison_id,model_id", ignoreDuplicates: true });

          const ym = new Date().toISOString().slice(0, 7).replace("-", "");
          await idempotentIncr(
            `lx:${e}:invocations:${orgId}:${ym}`,
            `lx:${e}:accounted:${resultId!}`,
            inputTokens + outputTokens,
          ).catch(() => {});

          // @ts-ignore
          await privateDb.from("comparison_results").update({ accounting_done: true }).eq("id", resultId!);
        }

        syncResults.push({
          prompt_slug: rp.entry.slug ?? null,
          prompt_version_id: rp.promptVersionId,
          prompt_tag: rp.entry.tag ?? null,
          model_id: model.model_id,
          output,
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          total_tokens: inputTokens + outputTokens,
          estimated_cost_usd: costUsd,
          latency_ms: latencyMs,
          evaluator_score: null,
        });
      }

      // Mark each comparison complete as we finish it
      // @ts-ignore
      await privateDb.from("comparisons").update({
        status: "complete",
        completed_at: new Date().toISOString(),
      }).eq("id", comparisonId);
    }

    // @ts-ignore
    await privateDb.from("test_runs").update({
      status: "complete",
      completed_at: new Date().toISOString(),
    }).eq("id", runId);

    // Fire scoring asynchronously
    if (evaluator) {
      for (let i = 0; i < resolvedPrompts.length; i++) {
        const comparisonId = comparisonIds[i];
        for (const r of syncResults.filter((s) => s.prompt_version_id === resolvedPrompts[i].promptVersionId)) {
          // @ts-ignore
          const { data: resultRow } = await privateDb.from("comparison_results")
            .select("id").eq("comparison_id", comparisonId).eq("model_id", r.model_id).maybeSingle();
          if (resultRow?.id) {
            await publish("score-outputs", {
              result_id: resultRow.id,
              comparison_id: comparisonId,
              model_id: r.model_id,
              reference_answer,
            }, { retries: 3, deduplicationId: `score-${resultRow.id}` }).catch(() => {});
          }
        }
      }
    }

    return jsonResponse({
      run_id: runId,
      comparison_ids: comparisonIds,
      status: "complete",
      results: syncResults,
    });
  } catch (err) {
    console.error("[run-tests]", (err as Error).message);
    return errorResponse((err as Error).message, 500);
  }
});
