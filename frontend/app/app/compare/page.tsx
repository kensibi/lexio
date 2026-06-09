"use client";

import { useState, useEffect, useRef } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Play, Lock, CheckCircle2, XCircle, Clock } from "lucide-react";
import { createClient } from "@/lib/supabase";
import { callFunction } from "@/lib/api";
import type { ModelConfig, ComparisonResult } from "@/types";

const PROVIDER_LABELS: Record<string, string> = {
  anthropic: "Anthropic",
  openai:    "OpenAI",
  google:    "Google",
};

type ResultStatus = "pending" | "running" | "complete" | "failed";

interface ModelResult {
  modelId: string;
  status: ResultStatus;
  output: string;
  latency_ms: number | null;
  cost_usd: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  composite_score: number | null;
}

export default function ComparePage() {
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [promptText, setPromptText] = useState("");
  const [selectedModels, setSelectedModels] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<ModelResult[]>([]);
  const [running, setRunning] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const channelRef = useRef<ReturnType<ReturnType<typeof createClient>["channel"]> | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const supabase = createClient();
    supabase.schema("api" as never).from("available_models").select("*").eq("is_active" as never, true)
      .then(({ data }) => setModels((data ?? []) as ModelConfig[]));
    return () => {
      if (channelRef.current) channelRef.current.unsubscribe();
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  function toggleModel(id: string) {
    setSelectedModels(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function handleRun() {
    if (!promptText || selectedModels.size === 0) return;
    setRunning(true);
    setShowResults(true);
    setError(null);
    const modelIds = [...selectedModels];
    setResults(modelIds.map(id => ({
      modelId: id, status: "pending", output: "", latency_ms: null, cost_usd: null,
      input_tokens: null, output_tokens: null, composite_score: null,
    })));

    try {
      const { comparison_id } = await callFunction<{ comparison_id: string; status: string }>(
        "submit-comparison",
        { raw_prompt_text: promptText, model_ids: modelIds },
      );

      // Mark all as running immediately
      setResults(prev => prev.map(r => ({ ...r, status: "running" as ResultStatus })));

      const supabase = createClient();

      // Subscribe to Realtime broadcast for this comparison
      const channel = supabase.channel(`comparison_result:${comparison_id}`)
        .on("broadcast", { event: "result" }, ({ payload }: { payload: Partial<ComparisonResult> }) => {
          setResults(prev => prev.map(r =>
            r.modelId === payload.model_id
              ? {
                  ...r,
                  status: "complete" as ResultStatus,
                  output: payload.output_text ?? "",
                  latency_ms: payload.latency_ms ?? null,
                  cost_usd: payload.cost_usd ?? null,
                  input_tokens: payload.input_tokens ?? null,
                  output_tokens: payload.output_tokens ?? null,
                  composite_score: payload.composite_score ?? null,
                }
              : r
          ));
        })
        .subscribe();
      channelRef.current = channel;

      // Fallback polling starting at T+5s
      setTimeout(() => {
        pollRef.current = setInterval(async () => {
          const { data: compData } = await supabase.schema("api" as never)
            .from("my_comparisons").select("status, completed_at").eq("id", comparison_id).single();
          if (!compData) return;

          if (compData.status === "complete" || compData.status === "failed") {
            clearInterval(pollRef.current!);
            channel.unsubscribe();

            const { data: resultRows } = await supabase.schema("api" as never)
              .from("my_comparison_results")
              .select("*")
              .eq("comparison_id", comparison_id);

            setResults(prev => prev.map(r => {
              const row = (resultRows ?? []).find((x: ComparisonResult) => x.model_id === r.modelId);
              if (!row) return { ...r, status: compData.status === "failed" ? "failed" as ResultStatus : r.status };
              return {
                ...r,
                status: "complete" as ResultStatus,
                output: row.output_text ?? "",
                latency_ms: row.latency_ms,
                cost_usd: row.cost_usd,
                input_tokens: row.input_tokens,
                output_tokens: row.output_tokens,
                composite_score: row.composite_score,
              };
            }));
            setRunning(false);
          }
        }, 3000);
      }, 5000);

      // Hard timeout at 120s
      setTimeout(() => {
        if (running) {
          clearInterval(pollRef.current!);
          if (channelRef.current) channelRef.current.unsubscribe();
          setResults(prev => prev.map(r => r.status === "pending" || r.status === "running" ? { ...r, status: "failed" } : r));
          setRunning(false);
          setError("Comparison timed out after 120 seconds.");
        }
      }, 120_000);

    } catch (e) {
      setError((e as Error).message);
      setResults(prev => prev.map(r => ({ ...r, status: "failed" })));
      setRunning(false);
    }
  }

  const byProvider = Object.entries(PROVIDER_LABELS).map(([key, label]) => ({
    key, label, models: models.filter(m => m.provider === key),
  })).filter(g => g.models.length > 0);

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader title="Compare" description="Run prompts across multiple models and score the results" />

      {error && (
        <div className="mb-4 px-4 py-2.5 rounded border border-[#2d1a1a] bg-[#2d1a1a] text-[12px] text-[#cc4b4b]">{error}</div>
      )}

      <div className="card-base mb-5">
        <div className="p-4 grid grid-cols-2 gap-6">
          <div>
            <Textarea
              value={promptText}
              onChange={e => setPromptText(e.target.value)}
              placeholder="Enter your prompt here…"
              className="text-[12px] font-mono border-[#2f2f2f] focus:border-[#3ecf8e] resize-none bg-[#1a1a1a] text-[#d4d4d8] placeholder:text-[#3f3f3f]"
              rows={8}
            />
          </div>

          <div>
            <p className="text-[12px] font-semibold text-[#d4d4d8] mb-2">Models</p>
            {byProvider.length === 0 ? (
              <p className="text-[12px] text-[#9ca3af]">No models configured. Run refresh-model-configs to populate.</p>
            ) : (
              <div className="space-y-3">
                {byProvider.map(({ key, label, models: groupModels }) => (
                  <div key={key}>
                    <p className="text-[10px] font-semibold text-[#9ca3af] uppercase tracking-wide mb-1.5">{label}</p>
                    <div className="space-y-1">
                      {groupModels.map(m => (
                        <label key={m.model_id} className={`flex items-center justify-between p-2 rounded border cursor-pointer transition-colors ${
                          selectedModels.has(m.model_id)
                            ? "border-[#3ecf8e] bg-[#0d2b1e]"
                            : "border-[#2f2f2f] hover:border-[#52525b]"
                        }`}>
                          <div className="flex items-center gap-2">
                            <input type="checkbox" checked={selectedModels.has(m.model_id)} onChange={() => toggleModel(m.model_id)} className="w-3 h-3 accent-[#3ecf8e]" />
                            <span className="text-[12px] text-[#d4d4d8]">{m.display_name}</span>
                          </div>
                          <span className="text-[10px] text-[#52525b]">${(m.input_cost_per_1k * 1000).toFixed(2)}/1M</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="border-t border-[#2f2f2f] px-4 py-3 bg-[#1e1e1e] flex items-center gap-2">
          <Lock className="w-3.5 h-3.5 text-[#9ca3af]" />
          <span className="text-[12px] text-[#9ca3af]">Eval criteria scoring is available on Pro plan.</span>
          <a href="/app/settings/billing" className="text-[12px] text-[#3ecf8e] hover:underline">Upgrade</a>
        </div>

        <div className="border-t border-[#2f2f2f] px-4 py-3 flex items-center justify-between">
          <span className="text-[12px] text-[#9ca3af]">
            {selectedModels.size > 0 ? `${selectedModels.size} model${selectedModels.size > 1 ? "s" : ""} selected` : "Select at least 1 model"}
          </span>
          <Button onClick={handleRun} disabled={running || !promptText || selectedModels.size === 0} className="h-8 text-[12px] bg-[#3ecf8e] hover:bg-[#2db97d] text-white gap-1.5">
            <Play className="w-3.5 h-3.5" />
            {running ? "Running…" : `Compare across ${selectedModels.size || "N"} model${selectedModels.size > 1 ? "s" : ""}`}
          </Button>
        </div>
      </div>

      {showResults && (
        <div className="animate-fade-in">
          <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${results.length}, minmax(0, 1fr))` }}>
            {results.map(r => {
              const model = models.find(m => m.model_id === r.modelId);
              return (
                <div key={r.modelId} className="card-base overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[#2f2f2f] flex items-center justify-between">
                    <div>
                      <p className="text-[12px] font-semibold text-[#ededed]">{model?.display_name ?? r.modelId}</p>
                      <p className="text-[10px] text-[#52525b]">{PROVIDER_LABELS[model?.provider ?? ""]}</p>
                    </div>
                    {r.status === "pending"  && <div className="w-2 h-2 rounded-full bg-[#9ca3af] pulse-dot" />}
                    {r.status === "running"  && <div className="w-2 h-2 rounded-full bg-[#3ecf8e] pulse-dot" />}
                    {r.status === "complete" && <CheckCircle2 className="w-4 h-4 text-[#3ecf8e]" />}
                    {r.status === "failed"   && <XCircle className="w-4 h-4 text-[#cc4b4b]" />}
                  </div>
                  <div className="p-4 min-h-[120px] flex items-start">
                    {r.status === "pending"  && <div className="flex items-center gap-2 text-[12px] text-[#9ca3af]"><Clock className="w-3.5 h-3.5" /> Waiting…</div>}
                    {r.status === "running"  && <div className="space-y-1.5 w-full">{[1,2,3].map(i => <div key={i} className="h-2 bg-[#2a2a2a] rounded animate-pulse" style={{ width: `${60 + i * 12}%` }} />)}</div>}
                    {r.status === "complete" && (
                      <div className="w-full">
                        <p className="text-[12px] text-[#d4d4d8] font-mono whitespace-pre-wrap mb-3">{r.output}</p>
                        <div className="flex gap-4 text-[10px] text-[#52525b]">
                          {r.latency_ms && <span>{r.latency_ms}ms</span>}
                          {r.cost_usd && <span>${r.cost_usd.toFixed(4)}</span>}
                          {r.composite_score != null && <span>Score: {(r.composite_score * 100).toFixed(0)}%</span>}
                        </div>
                      </div>
                    )}
                    {r.status === "failed"   && <p className="text-[12px] text-[#cc4b4b]">Request failed.</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
