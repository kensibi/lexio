"use client";

import { useState, useEffect, useRef } from "react";
import { Play, Lock, CheckCircle2, XCircle, Clock, Zap, DollarSign, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { createClient } from "@/lib/supabase";
import { callFunction } from "@/lib/api";
import type { ModelConfig, ComparisonResult } from "@/types";

const PROVIDER_LABELS: Record<string, string> = {
  anthropic: "Anthropic",
  openai:    "OpenAI",
  google:    "Google",
};

const MODEL_COLORS: Record<string, string> = {
  anthropic: "#a78bfa",
  openai:    "#60a5fa",
  google:    "#f59e0b",
};

type ResultStatus = "pending" | "running" | "complete" | "failed";

interface ModelResult {
  modelId: string;
  provider: string;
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
    setResults(modelIds.map(id => {
      const m = models.find(x => x.model_id === id);
      return { modelId: id, provider: m?.provider ?? "", status: "pending", output: "",
        latency_ms: null, cost_usd: null, input_tokens: null, output_tokens: null, composite_score: null };
    }));

    try {
      const { comparison_id } = await callFunction<{ comparison_id: string; status: string }>(
        "submit-comparison", { raw_prompt_text: promptText, model_ids: modelIds },
      );
      setResults(prev => prev.map(r => ({ ...r, status: "running" as ResultStatus })));
      const supabase = createClient();

      const channel = supabase.channel(`comparison_result:${comparison_id}`)
        .on("broadcast", { event: "result" }, ({ payload }: { payload: Partial<ComparisonResult> }) => {
          setResults(prev => prev.map(r =>
            r.modelId === payload.model_id
              ? { ...r, status: "complete" as ResultStatus, output: payload.output_text ?? "",
                  latency_ms: payload.latency_ms ?? null, cost_usd: payload.cost_usd ?? null,
                  input_tokens: payload.input_tokens ?? null, output_tokens: payload.output_tokens ?? null,
                  composite_score: payload.composite_score ?? null }
              : r
          ));
        }).subscribe();
      channelRef.current = channel;

      setTimeout(() => {
        pollRef.current = setInterval(async () => {
          const { data: compData } = await supabase.schema("api" as never)
            .from("my_comparisons").select("status, completed_at").eq("id", comparison_id).single();
          if (!compData) return;
          if (compData.status === "complete" || compData.status === "failed") {
            clearInterval(pollRef.current!);
            channel.unsubscribe();
            const { data: resultRows } = await supabase.schema("api" as never)
              .from("my_comparison_results").select("*").eq("comparison_id", comparison_id);
            setResults(prev => prev.map(r => {
              const row = (resultRows ?? []).find((x: ComparisonResult) => x.model_id === r.modelId);
              if (!row) return { ...r, status: compData.status === "failed" ? "failed" as ResultStatus : r.status };
              return { ...r, status: "complete" as ResultStatus, output: row.output_text ?? "",
                latency_ms: row.latency_ms, cost_usd: row.cost_usd,
                input_tokens: row.input_tokens, output_tokens: row.output_tokens, composite_score: row.composite_score };
            }));
            setRunning(false);
          }
        }, 3000);
      }, 5000);

      setTimeout(() => {
        if (running) {
          clearInterval(pollRef.current!);
          if (channelRef.current) channelRef.current.unsubscribe();
          setResults(prev => prev.map(r => r.status !== "complete" ? { ...r, status: "failed" } : r));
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

  const bestResult = results.length > 0
    ? results.reduce<ModelResult | null>((b, r) =>
        r.composite_score != null && (b === null || r.composite_score > (b.composite_score ?? 0)) ? r : b, null)
    : null;

  return (
    <div className="flex h-full animate-fade-in" style={{ height: "calc(100vh - 48px)" }}>

      {/* ── Left workbench panel ── */}
      <div
        className="w-[300px] flex-shrink-0 flex flex-col border-r overflow-y-auto"
        style={{ background: "#1a1a1a", borderColor: "#2d2d2d" }}
      >
        <div className="p-5 border-b" style={{ borderColor: "#2d2d2d" }}>
          <p className="text-[11px] font-semibold uppercase tracking-widest mb-3" style={{ color: "#404040" }}>Prompt</p>
          <Textarea
            value={promptText}
            onChange={e => setPromptText(e.target.value)}
            placeholder="Enter your prompt…"
            className="text-[12px] font-mono resize-none rounded-lg"
            style={{ background: "#141414", borderColor: "#2d2d2d", color: "#d0d0d0", minHeight: 160 }}
            rows={8}
          />
        </div>

        <div className="p-5 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-widest mb-3" style={{ color: "#404040" }}>Models</p>

          {byProvider.length === 0 ? (
            <p className="text-[11px]" style={{ color: "#505050" }}>No models configured.</p>
          ) : (
            <div className="space-y-4">
              {byProvider.map(({ key, label, models: groupModels }) => (
                <div key={key}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider mb-2 flex items-center gap-1.5" style={{ color: "#505050" }}>
                    <span className="w-1.5 h-1.5 rounded-full" style={{ background: MODEL_COLORS[key] ?? "#505050" }} />
                    {label}
                  </p>
                  <div className="space-y-1">
                    {groupModels.map(m => {
                      const selected = selectedModels.has(m.model_id);
                      return (
                        <label
                          key={m.model_id}
                          className="flex items-center justify-between p-2.5 rounded-lg cursor-pointer transition-all border"
                          style={selected
                            ? { borderColor: MODEL_COLORS[key] ?? "#3ecf8e", background: `${MODEL_COLORS[key] ?? "#3ecf8e"}10` }
                            : { borderColor: "#252525", background: "#1e1e1e" }
                          }
                        >
                          <div className="flex items-center gap-2">
                            <input type="checkbox" checked={selected} onChange={() => toggleModel(m.model_id)}
                              className="w-3 h-3 accent-[#3ecf8e]" />
                            <span className="text-[11px] font-medium" style={{ color: selected ? "#e0e0e0" : "#606060" }}>
                              {m.display_name}
                            </span>
                          </div>
                          <span className="text-[9px] font-mono" style={{ color: "#404040" }}>
                            ${(m.input_cost_per_1k * 1000).toFixed(2)}/1M
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Run button */}
        <div className="p-4 border-t" style={{ borderColor: "#2d2d2d" }}>
          {error && (
            <div className="mb-3 px-3 py-2 rounded-lg text-[11px]" style={{ background: "rgba(204,75,75,0.1)", color: "#cc4b4b" }}>
              {error}
            </div>
          )}
          <div className="flex items-center gap-2 mb-3 text-[10px]" style={{ color: "#404040" }}>
            <Lock className="w-3 h-3" />
            <span>LLM scoring · </span>
            <a href="/app/settings/billing" className="underline" style={{ color: "#3ecf8e" }}>Pro plan</a>
          </div>
          <Button
            onClick={handleRun}
            disabled={running || !promptText || selectedModels.size === 0}
            className="w-full h-9 text-[12px] font-medium text-white gap-2 rounded-lg transition-opacity hover:opacity-90 disabled:opacity-40"
            style={{ background: "#3ecf8e" }}
          >
            <Play className="w-3.5 h-3.5" />
            {running ? "Running…" : `Compare ${selectedModels.size > 0 ? selectedModels.size : ""} model${selectedModels.size !== 1 ? "s" : ""}`}
          </Button>
        </div>
      </div>

      {/* ── Right results area ── */}
      <div className="flex-1 overflow-x-auto overflow-y-auto p-5" style={{ background: "#141414" }}>
        {!showResults ? (
          <div className="flex flex-col items-center justify-center h-full text-center" style={{ minHeight: 400 }}>
            <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-5" style={{ background: "#1e1e1e" }}>
              <Play className="w-7 h-7" style={{ color: "#303030" }} />
            </div>
            <p className="text-[14px] font-medium mb-2" style={{ color: "#404040" }}>Ready to compare</p>
            <p className="text-[12px] max-w-[260px]" style={{ color: "#383838" }}>
              Write a prompt, select models, and hit Compare
            </p>
          </div>
        ) : (
          <div
            className="grid gap-4 h-full stagger"
            style={{ gridTemplateColumns: `repeat(${results.length}, minmax(280px, 1fr))` }}
          >
            {results.map((r, i) => {
              const model = models.find(m => m.model_id === r.modelId);
              const accentColor = MODEL_COLORS[r.provider] ?? "#3ecf8e";
              const isBest = bestResult?.modelId === r.modelId && r.status === "complete";

              return (
                <div
                  key={r.modelId}
                  className="animate-result-in flex flex-col rounded-xl border overflow-hidden"
                  style={{
                    animationDelay: `${i * 80}ms`,
                    background: "#1e1e1e",
                    borderColor: isBest ? accentColor : "#2d2d2d",
                    boxShadow: isBest ? `0 0 0 1px ${accentColor}30` : "none",
                  }}
                >
                  {/* Card header */}
                  <div
                    className="px-4 py-3 flex items-center justify-between border-b"
                    style={{ borderColor: "#252525", borderTop: `2px solid ${accentColor}` }}
                  >
                    <div>
                      <p className="text-[12px] font-semibold" style={{ color: "#e0e0e0" }}>
                        {model?.display_name ?? r.modelId}
                      </p>
                      <p className="text-[10px] mt-0.5" style={{ color: "#505050" }}>
                        {PROVIDER_LABELS[r.provider] ?? r.provider}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {isBest && (
                        <span
                          className="text-[9px] font-bold px-2 py-0.5 rounded-full tracking-wider"
                          style={{ background: `${accentColor}20`, color: accentColor }}
                        >
                          BEST
                        </span>
                      )}
                      {r.composite_score != null && (
                        <span className="text-[11px] font-semibold tabular-nums" style={{ color: accentColor }}>
                          {(r.composite_score * 100).toFixed(0)}%
                        </span>
                      )}
                      {r.status === "pending"  && <div className="w-2 h-2 rounded-full pulse-dot" style={{ background: "#404040" }} />}
                      {r.status === "running"  && <div className="w-2 h-2 rounded-full pulse-dot" style={{ background: accentColor }} />}
                      {r.status === "complete" && <CheckCircle2 className="w-4 h-4" style={{ color: accentColor }} />}
                      {r.status === "failed"   && <XCircle className="w-4 h-4 text-[#cc4b4b]" />}
                    </div>
                  </div>

                  {/* Output */}
                  <div className="flex-1 p-4">
                    {r.status === "pending" && (
                      <div className="flex items-center gap-2 text-[11px]" style={{ color: "#404040" }}>
                        <Clock className="w-3.5 h-3.5" /> Waiting in queue…
                      </div>
                    )}
                    {r.status === "running" && (
                      <div className="space-y-2">
                        {[80, 65, 72].map((w, i) => (
                          <div key={i} className="h-2 rounded-full animate-pulse" style={{ width: `${w}%`, background: "#252525" }} />
                        ))}
                      </div>
                    )}
                    {r.status === "complete" && (
                      <p className="text-[12px] font-mono leading-relaxed whitespace-pre-wrap" style={{ color: "#c0c0c0" }}>
                        {r.output}
                      </p>
                    )}
                    {r.status === "failed" && (
                      <p className="text-[12px]" style={{ color: "#cc4b4b" }}>Request failed.</p>
                    )}
                  </div>

                  {/* Stats footer */}
                  {r.status === "complete" && (
                    <div
                      className="px-4 py-2.5 flex items-center gap-4 border-t"
                      style={{ borderColor: "#252525", background: "#1a1a1a" }}
                    >
                      {r.latency_ms && (
                        <span className="flex items-center gap-1 text-[10px] tabular-nums" style={{ color: "#505050" }}>
                          <Timer className="w-3 h-3" />{r.latency_ms}ms
                        </span>
                      )}
                      {r.cost_usd && (
                        <span className="flex items-center gap-1 text-[10px] tabular-nums" style={{ color: "#505050" }}>
                          <DollarSign className="w-3 h-3" />{r.cost_usd.toFixed(4)}
                        </span>
                      )}
                      {(r.input_tokens || r.output_tokens) && (
                        <span className="flex items-center gap-1 text-[10px] tabular-nums" style={{ color: "#505050" }}>
                          <Zap className="w-3 h-3" />{((r.input_tokens ?? 0) + (r.output_tokens ?? 0)).toLocaleString()} tok
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
