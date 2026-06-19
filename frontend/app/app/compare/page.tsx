"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { Play, CheckCircle2, XCircle, Clock, Zap, ArrowUpDown, AlertTriangle, BarChart2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase";
import { callFunction } from "@/lib/api";
import type { ModelConfig, ComparisonResult } from "@/types";

const PROVIDER_LABELS: Record<string, string> = {
  anthropic:   "Anthropic",
  openai:      "OpenAI",
  google:      "Google",
  openrouter:  "OpenRouter",
  "self-hosted": "Self-hosted",
};

const MODEL_COLORS: Record<string, string> = {
  anthropic:   "var(--secondary)",
  openai:      "var(--primary)",
  google:      "var(--chart-3)",
  openrouter:  "var(--chart-1)",
  "self-hosted": "var(--chart-5)",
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
  error_message: string | null;
}

type SortKey = "composite_score" | "cost_usd" | "total_tokens" | "latency_ms";

function isSelectableModel(model: ModelConfig) {
  return model.provider !== "self-hosted" && !model.model_id.startsWith("phi35-eval");
}

export default function ComparePage() {
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [prompts, setPrompts] = useState<{id: string; slug: string; name: string}[]>([]);
  const [selectedPromptId, setSelectedPromptId] = useState<string>("");
  const [versions, setVersions] = useState<{id: string; version_number: number; label: string | null}[]>([]);
  const [selectedVersionId, setSelectedVersionId] = useState<string>("");
  const [selectedModels, setSelectedModels] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<ModelResult[]>([]);
  const [running, setRunning] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortKey>("composite_score");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [registeredProviders, setRegisteredProviders] = useState<Set<string>>(new Set());
  const channelRef = useRef<ReturnType<ReturnType<typeof createClient>["channel"]> | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runningRef = useRef(false);

  function clearRunTimers() {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }

  useEffect(() => {
    const supabase = createClient();
    supabase.schema("api" as never).from("available_models").select("*")
      .then(({ data }) => setModels(((data ?? []) as ModelConfig[]).filter(isSelectableModel)));
    callFunction<{ data: {id: string; slug: string; name: string}[] }>("dashboard/prompts", undefined, "GET")
      .then(({ data }) => setPrompts(data ?? []));
    callFunction<{ credentials: { provider: string; created_at: string }[] }>("dashboard/provider-keys", undefined, "GET")
      .then(({ credentials }) => setRegisteredProviders(new Set(credentials.map(c => c.provider))))
      .catch(() => {});
    return () => {
      if (channelRef.current) channelRef.current.unsubscribe();
      clearRunTimers();
    };
  }, []);

  useEffect(() => {
    if (!selectedPromptId) {
      setVersions([]);
      setSelectedVersionId("");
      return;
    }
    callFunction<{ data: {id: string; version_number: number; label: string | null}[] }>(
      `dashboard/prompts/${selectedPromptId}/versions`, undefined, "GET"
    ).then(({ data }) => {
      setVersions(data ?? []);
      setSelectedVersionId("");
    });
  }, [selectedPromptId]);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  function toggleModel(id: string) {
    setSelectedModels(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function handleRun() {
    if (!selectedVersionId || selectedModels.size === 0) return;
    clearRunTimers();
    if (channelRef.current) {
      channelRef.current.unsubscribe();
      channelRef.current = null;
    }
    setRunning(true);
    runningRef.current = true;
    setShowResults(true);
    setError(null);
    const modelIds = [...selectedModels];
    setResults(modelIds.map(id => {
      const m = models.find(x => x.model_id === id);
      return { modelId: id, provider: m?.provider ?? "", status: "pending", output: "",
        latency_ms: null, cost_usd: null, input_tokens: null, output_tokens: null, composite_score: null,
        error_message: null };
    }));

    try {
      const { comparison_id } = await callFunction<{ comparison_id: string; status: string }>(
        "sdk/comparisons", {
          prompt_version_id: selectedVersionId,
          model_ids: modelIds,
          eval_criteria: [{ name: "quality", weight: 1, description: "Overall quality, accuracy, and helpfulness of the response" }],
        },
      );
      setResults(prev => prev.map(r => ({ ...r, status: "running" as ResultStatus })));
      const supabase = createClient();

      const channel = supabase.channel(`comparison_result:${comparison_id}`)
        .on("broadcast", { event: "result" }, async ({ payload }: { payload: Partial<ComparisonResult> }) => {
          if (!payload.model_id) return;
          // Keep spinner while fetching the full result row
          const fetchFull = async () => {
            const { data: rows } = await supabase.schema("api" as never)
              .from("my_comparison_results").select("*")
              .eq("comparison_id", comparison_id)
              .eq("model_id", payload.model_id);
            return (rows ?? []).find((x: ComparisonResult) => x.model_id === payload.model_id) ?? null;
          };
          let row = await fetchFull();
          if (!row) {
            // Retry once after a short delay
            await new Promise(res => setTimeout(res, 1500));
            row = await fetchFull();
          }
          if (row) {
            setResults(prev => prev.map(r =>
              r.modelId === payload.model_id
                ? { ...r, status: row!.error_message ? "failed" as ResultStatus : "complete" as ResultStatus,
                    output: row!.output_text ?? "",
                    latency_ms: row!.latency_ms ?? null, cost_usd: row!.cost_usd ?? null,
                    input_tokens: row!.input_tokens ?? null, output_tokens: row!.output_tokens ?? null,
                    composite_score: row!.composite_score ?? null,
                    error_message: row!.error_message ?? null }
                : r
            ));
          }
          // If fetch still fails, leave status as "running" so polling fallback handles it
        }).subscribe();
      channelRef.current = channel;

      setTimeout(() => {
        pollRef.current = setInterval(async () => {
          const { data: compData } = await supabase.schema("api" as never)
            .from("my_comparisons").select("status, completed_at").eq("id", comparison_id).single();
          if (!compData) return;
          if (compData.status === "complete" || compData.status === "failed") {
            clearRunTimers();
            channel.unsubscribe();
            const { data: resultRows } = await supabase.schema("api" as never)
              .from("my_comparison_results").select("*").eq("comparison_id", comparison_id);
            setResults(prev => prev.map(r => {
              const row = (resultRows ?? []).find((x: ComparisonResult) => x.model_id === r.modelId);
              if (!row) {
                return {
                  ...r,
                  status: "failed" as ResultStatus,
                  error_message: compData.status === "failed" ? "Comparison failed before this model returned a result." : "No result row returned.",
                };
              }
              return { ...r, status: row.error_message ? "failed" as ResultStatus : "complete" as ResultStatus,
                output: row.output_text ?? "",
                latency_ms: row.latency_ms, cost_usd: row.cost_usd,
                input_tokens: row.input_tokens, output_tokens: row.output_tokens,
                composite_score: row.composite_score, error_message: row.error_message ?? null };
            }));
            setRunning(false);
            runningRef.current = false;
          }
        }, 3000);
      }, 5000);

      timeoutRef.current = setTimeout(() => {
        if (runningRef.current) {
          clearRunTimers();
          if (channelRef.current) channelRef.current.unsubscribe();
          setResults(prev => prev.map(r => r.status !== "complete"
            ? { ...r, status: "failed", error_message: "Comparison timed out after 120 seconds." }
            : r
          ));
          setRunning(false);
          runningRef.current = false;
          setError("Comparison timed out after 120 seconds.");
        }
      }, 120_000);

    } catch (e) {
      setError((e as Error).message);
      setResults(prev => prev.map(r => ({ ...r, status: "failed", error_message: (e as Error).message })));
      setRunning(false);
      runningRef.current = false;
    }
  }

  const providerKeys = Array.from(new Set([
    ...Object.keys(PROVIDER_LABELS),
    ...models.map(m => m.provider),
  ]));

  const byProvider = providerKeys.map((key) => ({
    key,
    label: PROVIDER_LABELS[key] ?? key.replace(/[-_]/g, " ").replace(/\b\w/g, c => c.toUpperCase()),
    models: models.filter(m => m.provider === key),
  })).filter(g => g.models.length > 0 && registeredProviders.has(g.key));

  const bestResult = results.length > 0
    ? results.reduce<ModelResult | null>((b, r) =>
        r.composite_score != null && (b === null || r.composite_score > (b.composite_score ?? 0)) ? r : b, null)
    : null;

  const sortedResults = useMemo(() => {
    const completed = results.filter(r => r.status === "complete");
    const rest = results.filter(r => r.status !== "complete");
    const getValue = (r: ModelResult): number => {
      if (sortBy === "composite_score") return r.composite_score ?? -1;
      if (sortBy === "cost_usd") return r.cost_usd ?? Infinity;
      if (sortBy === "total_tokens") return (r.input_tokens ?? 0) + (r.output_tokens ?? 0);
      return r.latency_ms ?? Infinity;
    };
    const sorted = [...completed].sort((a, b) =>
      sortDir === "desc" ? getValue(b) - getValue(a) : getValue(a) - getValue(b)
    );
    return [...sorted, ...rest];
  }, [results, sortBy, sortDir]);

  function cycleSortDir(key: SortKey) {
    if (sortBy === key) setSortDir(d => d === "desc" ? "asc" : "desc");
    else { setSortBy(key); setSortDir("desc"); }
  }

  return (
    <div className="flex flex-col md:flex-row animate-fade-in bg-background md:h-full" style={{ minHeight: "calc(100vh - 48px)" }}>

      {/* ── Left workbench panel ── */}
      <div
        className="w-full md:w-[320px] md:flex-shrink-0 flex flex-col border-b md:border-b-0 md:border-r border-border/30 bg-layer-lowest shadow-2xl max-h-[60vh] md:max-h-none"
      >
        <div className="p-6 border-b border-border/20">
          <p className="text-[11px] font-bold uppercase tracking-[0.15em] mb-4 text-muted-foreground/60 flex items-center justify-between">
            Prompt Configuration
            <span className="text-[9px] bg-layer-high px-1.5 py-0.5 rounded text-muted-foreground">JS/TS</span>
          </p>
          <select
            value={selectedPromptId}
            onChange={e => setSelectedPromptId(e.target.value)}
            className="w-full text-[13px] font-mono rounded-xl border border-border/30 bg-layer-low text-foreground/90 focus:ring-primary/20 focus:border-primary/50 px-3 py-2 mb-3"
          >
            <option value="">Select a prompt…</option>
            {prompts.map(p => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          {selectedPromptId && (
            <select
              value={selectedVersionId}
              onChange={e => setSelectedVersionId(e.target.value)}
              className="w-full text-[13px] font-mono rounded-xl border border-border/30 bg-layer-low text-foreground/90 focus:ring-primary/20 focus:border-primary/50 px-3 py-2"
            >
              <option value="">Select a version…</option>
              {versions.map(v => (
                <option key={v.id} value={v.id}>v{v.version_number}{v.label ? ` — ${v.label}` : ""}</option>
              ))}
            </select>
          )}
        </div>

        <div className="p-6 flex-1 overflow-y-auto custom-scrollbar">
          <p className="text-[11px] font-bold uppercase tracking-[0.15em] mb-4 text-muted-foreground/60">Target Models</p>

          {byProvider.length === 0 ? (
            <p className="text-[13px] text-muted-foreground italic">
              {registeredProviders.size === 0
                ? "No provider keys registered. Add keys in Settings → Provider Keys."
                : "Fetching models…"}
            </p>
          ) : (
            <div className="space-y-6">
              {byProvider.map(({ key, label, models: groupModels }) => (
                <div key={key}>
                  <p className="text-[11px] font-bold uppercase tracking-widest mb-3 flex items-center gap-2 text-foreground/70">
                    <span className="w-2 h-2 rounded-full shadow-sm" style={{ background: MODEL_COLORS[key] ?? "var(--muted)" }} />
                    {label}
                  </p>
                  <div className="space-y-1.5">
                    {groupModels.map(m => {
                      const selected = selectedModels.has(m.model_id);
                      return (
                        <label
                          key={m.model_id}
                          className={`flex items-center justify-between p-3 rounded-xl cursor-pointer transition-all border ${
                            selected 
                              ? "border-primary/40 bg-primary/5 shadow-inner" 
                              : "border-border/10 bg-layer-low hover:border-border/30 hover:bg-layer-base"
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <input type="checkbox" checked={selected} onChange={() => toggleModel(m.model_id)}
                              className="w-3.5 h-3.5 accent-primary rounded-sm" />
                            <span className={`text-[13px] font-semibold transition-colors ${selected ? "text-foreground" : "text-muted-foreground"}`}>
                              {m.display_name}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono font-bold text-muted-foreground/40">
                            ${(m.input_cost_per_1k * 1000).toFixed(1)}M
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
        <div className="p-6 border-t border-border/30 bg-layer-lowest/80 backdrop-blur-md">
          {error && (
            <div className="mb-4 px-4 py-3 rounded-xl text-[12px] font-medium border border-destructive/20 bg-destructive/5 text-destructive animate-fade-in-fast">
              {error}
            </div>
          )}
          <Button
            onClick={handleRun}
            disabled={running || !selectedVersionId || selectedModels.size === 0}
            className="w-full h-11 text-[13px] font-bold text-primary-foreground bg-primary shadow-xl shadow-primary/10 gap-2.5 rounded-xl transition-all hover:scale-[1.01] active:scale-[0.99] disabled:opacity-30 disabled:scale-100"
          >
            <Play className="w-4 h-4 fill-current" />
            {running ? "Executing Runner…" : `Execute Benchmark (${selectedModels.size})`}
          </Button>
        </div>
      </div>

      {/* ── Right results area ── */}
      <div className="flex-1 overflow-x-auto overflow-y-auto p-4 md:p-8 bg-background relative custom-scrollbar">
        {!showResults ? (
          <div className="flex flex-col items-center justify-center h-full text-center">
            <div className="w-20 h-20 rounded-3xl flex items-center justify-center mb-6 bg-layer-low border border-border/20 shadow-inner">
              <Zap className="w-8 h-8 text-muted-foreground/20" />
            </div>
            <p className="text-lg font-bold text-foreground mb-2">Initialize Workspace</p>
            <p className="text-[14px] text-muted-foreground max-w-xs leading-relaxed">
              Select your models and define a prompt to start the comparative technical analysis.
            </p>
          </div>
        ) : (
          <>
          <div className="flex items-center justify-between mb-8">
            <div className="flex items-center gap-4">
              <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-muted-foreground/50">Analysis Matrix</span>
              {results.some(r => r.status === "complete") && (
                <div className="h-4 w-px bg-border/20" />
              )}
              {results.some(r => r.status === "complete") && (
                <div className="flex items-center gap-1.5">
                  {(["composite_score", "cost_usd", "total_tokens", "latency_ms"] as SortKey[]).map(key => {
                    const labels: Record<SortKey, string> = { composite_score: "Score", cost_usd: "Cost", total_tokens: "Tokens", latency_ms: "Latency" };
                    const active = sortBy === key;
                    return (
                      <button
                        key={key}
                        onClick={() => cycleSortDir(key)}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all ${
                          active
                            ? "bg-primary text-primary-foreground shadow-lg shadow-primary/10"
                            : "bg-layer-low text-muted-foreground hover:bg-layer-base hover:text-foreground border border-border/5"
                        }`}
                      >
                        {labels[key]}
                        {active && <ArrowUpDown className="w-3 h-3" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
               <span className="text-[11px] font-bold text-muted-foreground/60 bg-layer-low px-2.5 py-1 rounded-full border border-border/10 uppercase tracking-tighter">Live Monitor</span>
            </div>
          </div>

          <div
            className="grid gap-8 stagger items-start"
            style={{ gridTemplateColumns: `repeat(${results.length}, minmax(340px, 1fr))` }}
          >
            {sortedResults.map((r, i) => {
              const model = models.find(m => m.model_id === r.modelId);
              const accentColor = MODEL_COLORS[r.provider] ?? "var(--primary)";
              const isBest = bestResult?.modelId === r.modelId && r.status === "complete";

              return (
                <div
                  key={r.modelId}
                  className={`animate-result-in flex flex-col rounded-2xl border transition-all duration-500 overflow-hidden shadow-2xl ${
                    isBest ? "ring-2 ring-primary/20 scale-[1.01] z-10" : "hover:border-border/40"
                  }`}
                  style={{
                    animationDelay: `${i * 120}ms`,
                    background: "var(--layer-low)",
                    borderColor: isBest ? accentColor : "var(--border)",
                  }}
                >
                  {/* Card header */}
                  <div
                    className="px-6 py-5 flex items-center justify-between border-b relative"
                    style={{ borderColor: "rgba(255,255,255,0.05)", borderTop: `4px solid ${accentColor}` }}
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-[15px] font-bold text-foreground truncate tracking-tight">
                        {model?.display_name ?? r.modelId}
                      </p>
                      <p className="text-[11px] font-bold text-muted-foreground/50 uppercase tracking-widest mt-1">
                        {PROVIDER_LABELS[r.provider] ?? r.provider}
                      </p>
                    </div>
                    <div className="flex items-center gap-4 ml-4">
                      {isBest && (
                        <div className="flex items-center gap-1.5 bg-primary/20 text-primary px-2.5 py-1 rounded text-[10px] font-black uppercase tracking-tighter">
                          <Zap className="w-3.5 h-3.5 fill-current" /> Optimal
                        </div>
                      )}
                      {r.composite_score != null && (
                        <span className="text-[18px] font-black tabular-nums" style={{ color: accentColor }}>
                          {(r.composite_score * 100).toFixed(0)}%
                        </span>
                      )}
                      {r.status === "pending"  && <div className="w-3 h-3 rounded-full bg-muted animate-pulse" />}
                      {r.status === "running"  && <div className="w-3 h-3 rounded-full pulse-dot" style={{ background: accentColor }} />}
                      {r.status === "complete" && <CheckCircle2 className="w-5 h-5" style={{ color: accentColor }} />}
                      {r.status === "failed"   && <XCircle className="w-5 h-5 text-destructive" />}
                    </div>
                  </div>

                  {/* Output */}
                  <div className="flex-1 p-6 min-h-[240px] bg-layer-lowest/30">
                    {r.status === "pending" && (
                      <div className="flex flex-col items-center justify-center h-full gap-4 py-16">
                        <Clock className="w-6 h-6 text-muted-foreground/10 animate-spin-slow" />
                        <span className="text-[12px] font-bold text-muted-foreground/20 uppercase tracking-[0.3em]">Execution Queued</span>
                      </div>
                    )}
                    {r.status === "running" && (
                      <div className="space-y-4 py-6">
                        {[95, 80, 85, 65, 90, 72].map((w, i) => (
                          <div key={i} className="h-2 rounded-full animate-pulse bg-layer-high" style={{ width: `${w}%`, animationDelay: `${i * 150}ms` }} />
                        ))}
                      </div>
                    )}
                    {r.status === "complete" && (
                      <div className="relative">
                        <p className="text-[14px] font-mono leading-relaxed text-foreground/90 whitespace-pre-wrap selection:bg-primary/30">
                          {r.output}
                        </p>
                      </div>
                    )}
                    {r.status === "failed" && (
                      <div className="flex flex-col items-center justify-center h-full text-destructive/50 py-12">
                         <AlertTriangle className="w-10 h-10 mb-3" />
                         <p className="text-[13px] font-bold uppercase tracking-[0.2em]">Compute Error</p>
                         {r.error_message && (
                           <p className="mt-3 max-w-[260px] text-center text-[11px] font-medium normal-case tracking-normal text-destructive/70">
                             {r.error_message}
                           </p>
                         )}
                      </div>
                    )}
                  </div>

                  {/* Stats footer */}
                  {r.status === "complete" && (
                    <div
                      className="px-6 py-5 border-t bg-layer-low/60 backdrop-blur-md"
                      style={{ borderColor: "rgba(255,255,255,0.03)" }}
                    >
                      <div className="grid grid-cols-2 gap-6">
                        <div className="space-y-1">
                           <p className="text-[10px] font-bold text-muted-foreground/30 uppercase tracking-[0.15em] leading-none">Resource Cost</p>
                           <p className="text-[14px] font-black text-foreground/70 tabular-nums">${r.cost_usd?.toFixed(5)}</p>
                        </div>
                        <div className="space-y-1 text-right">
                           <p className="text-[10px] font-bold text-muted-foreground/30 uppercase tracking-[0.15em] leading-none">Execution Time</p>
                           <p className="text-[14px] font-black text-foreground/70 tabular-nums">{r.latency_ms}ms</p>
                        </div>
                      </div>
                      
                      <div className="mt-5 pt-4 border-t border-border/5 flex items-center justify-between">
                         <div className="flex items-center gap-2.5">
                           <BarChart2 className="w-3.5 h-3.5 text-primary/30" />
                           <span className="text-[11px] font-bold text-muted-foreground/40 tabular-nums uppercase tracking-tight">
                             {(r.input_tokens ?? 0) + (r.output_tokens ?? 0)} Context Tokens
                           </span>
                         </div>
                         {r.cost_usd != null && r.cost_usd > 0.01 && (
                            <span className="text-[10px] font-black px-2 py-0.5 rounded bg-chart-3/10 text-chart-3 uppercase tracking-tighter">
                              Scale Critical
                            </span>
                         )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          </>
        )}
      </div>
    </div>
  );
}
