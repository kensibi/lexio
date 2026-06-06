import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse, errorResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/auth.ts";
import { verifyQStashSignature } from "../_shared/qstash.ts";
import * as redis from "../_shared/redis.ts";

const PROVIDER_KEY_MAP: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_API_KEY",
};

const FIXTURE_PROMPT = "Say: OK";

async function testModel(model: { model_id: string; provider: string; invocation_url: string }): Promise<boolean> {
  const apiKey = Deno.env.get(PROVIDER_KEY_MAP[model.provider] ?? "");
  if (!apiKey) return false;
  try {
    const start = Date.now();
    const res = await fetch(model.invocation_url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: model.model_id, messages: [{ role: "user", content: FIXTURE_PROMPT }], max_tokens: 5 }),
    });
    const latency = Date.now() - start;
    console.log(`Model ${model.model_id}: ${res.ok ? "ok" : "fail"} ${latency}ms`); // status only, no response content
    return res.ok;
  } catch {
    return false;
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return corsResponse();
  if (!verifyQStashSignature(req)) return errorResponse("Unauthorized", 401);

  try {
    const db = serviceClient();

    // Load config from Supabase Storage
    const { data: fileData, error: storageErr } = await db.storage
      .from("configs")
      .download("model-configurations.json");

    if (storageErr) return errorResponse(`Storage error: ${storageErr.message}`, 500);

    const configs: Array<{
      model_id: string;
      provider: string;
      invocation_url: string;
      input_cost_per_1k: number;
    }> = JSON.parse(await fileData.text());

    const validated: typeof configs = [];
    const failed: string[] = [];

    for (const model of configs) {
      if (!model.model_id || !model.provider || !model.invocation_url) {
        failed.push(model.model_id ?? "unknown");
        continue;
      }
      const ok = await testModel(model);
      if (ok) validated.push(model);
      else failed.push(model.model_id);
    }

    // Upsert validated models
    if (validated.length > 0) {
      await db.schema("private" as never).from("model_configurations")
        .upsert(validated.map((m) => ({ ...m, is_active: true })), { onConflict: "model_id" });
    }

    // Mark failed as inactive
    if (failed.length > 0) {
      await db.schema("private" as never).from("model_configurations")
        .update({ is_active: false })
        .in("model_id", failed);
    }

    // Write active models to Redis cache
    const e = redis.env();
    await redis.set(`lx:${e}:models:active`, JSON.stringify(validated), 86_400);

    return jsonResponse({ validated: validated.length, failed, ts: new Date().toISOString() });
  } catch (e) {
    return errorResponse((e as Error).message, 500);
  }
});
