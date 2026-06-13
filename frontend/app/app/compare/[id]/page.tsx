"use client";

import { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { RotateCcw, CheckCircle2, XCircle, Link2, Check, Sparkles, ThumbsUp, ThumbsDown, X } from "lucide-react";
import { createClient } from "@/lib/supabase";
import type { Comparison, ComparisonResult } from "@/types";

interface Suggestion {
  id: string;
  revised_prompt_text: string;
  rationale: string;
  confidence: number;
  estimated_token_direction: "lower" | "same" | "higher";
  created_at: string;
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;

export default function CompareDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [results, setResults] = useState<ComparisonResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [suggestionsError, setSuggestionsError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [applied, setApplied] = useState<Set<string>>(new Set());

  function handleShare() {
    navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  useEffect(() => {
    if (!id) return;
    const supabase = createClient();

    async function fetchAll() {
      const [compRes, resultsRes] = await Promise.all([
        supabase.schema("api" as never).from("my_comparisons").select("*").eq("id" as never, id).single(),
        supabase.schema("api" as never).from("my_comparison_results").select("*").eq("comparison_id" as never, id).order("created_at" as never),
      ]);
      if (compRes.error) { setError(compRes.error.message); setLoading(false); return; }
      setComparison(compRes.data as Comparison);
      setResults((resultsRes.data ?? []) as ComparisonResult[]);
      setLoading(false);
    }

    fetchAll();

    // Subscribe to realtime updates if comparison is still running
    const channel = supabase.channel(`comparison_result:${id}`)
      .on("broadcast", { event: "result" }, async () => { await fetchAll(); })
      .subscribe();

    // Polling fallback every 3s while pending/running
    const poll = setInterval(async () => {
      const { data: comp } = await supabase.schema("api" as never).from("my_comparisons").select("status").eq("id" as never, id).single();
      if (comp?.status === "complete" || comp?.status === "failed") {
        clearInterval(poll);
        await fetchAll();
      }
    }, 3000);

    return () => { channel.unsubscribe(); clearInterval(poll); };
  }, [id]);

  async function handleGetSuggestions() {
    setSuggestionsLoading(true);
    setSuggestionsError(null);
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/generate-suggestions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ comparison_id: id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to generate suggestions");
      setSuggestions(json.suggestions ?? []);
    } catch (e) {
      setSuggestionsError((e as Error).message);
    } finally {
      setSuggestionsLoading(false);
    }
  }

  async function handleApply(suggestion: Suggestion) {
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/apply-suggestion`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ suggestion_id: suggestion.id }),
      });
      if (res.ok) setApplied((prev) => new Set([...prev, suggestion.id]));
    } catch { /* best-effort */ }
  }

  async function handleFeedback(suggestion: Suggestion, event_type: string) {
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      await fetch(`${SUPABASE_URL}/functions/v1/record-feedback`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ suggestion_id: suggestion.id, event_type }),
      });
      if (event_type === "dismissed") setDismissed((prev) => new Set([...prev, suggestion.id]));
    } catch { /* best-effort */ }
  }

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[400px]">
        <div className="w-6 h-6 border-2 border-[#3b82f6] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (error || !comparison) {
    return (
      <div className="p-6">
        <div className="card-base flex flex-col items-center justify-center py-20 text-center">
          <p className="text-[13px] font-medium text-[#cc4b4b] mb-1">Comparison not found</p>
          <p className="text-[12px] text-[#9ca3af]">{error ?? "No data returned."}</p>
        </div>
      </div>
    );
  }

  const best = results.reduce<ComparisonResult | null>((b, r) =>
    r.composite_score != null && (b === null || (r.composite_score > (b.composite_score ?? 0))) ? r : b, null);

  const visibleSuggestions = suggestions.filter((s) => !dismissed.has(s.id));

  const tokenDirLabel = { lower: "↓ fewer tokens", same: "≈ same tokens", higher: "↑ more tokens" };
  const tokenDirColor = { lower: "#3b82f6", same: "#9ca3af", higher: "#f59e0b" };

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader
        title="Comparison"
        description={`ID: ${id} · ${new Date(comparison.created_at).toLocaleString()}`}
        action={
          <div className="flex items-center gap-2">
            <span className={`text-[11px] px-2 py-0.5 rounded ${
              comparison.status === "complete" ? "bg-[#0d1b3e] text-[#3b82f6]" :
              comparison.status === "failed"   ? "bg-[#2d1a1a] text-[#cc4b4b]" :
                                                  "bg-[#2d2510] text-[#f59e0b]"
            }`}>{comparison.status}</span>
            <Button onClick={handleShare} variant="outline" className="h-8 text-[12px] border-[#2f2f2f] gap-1.5">
              {copied ? <Check className="w-3.5 h-3.5 text-[#3b82f6]" /> : <Link2 className="w-3.5 h-3.5" />}
              {copied ? "Copied!" : "Share"}
            </Button>
            <Button variant="outline" className="h-8 text-[12px] border-[#2f2f2f] gap-1.5">
              <RotateCcw className="w-3.5 h-3.5" /> Re-run
            </Button>
          </div>
        }
      />

      {comparison.raw_prompt_text && (
        <div className="card-base p-4 mb-5">
          <p className="text-[11px] font-semibold text-[#52525b] uppercase tracking-wide mb-2">Prompt</p>
          <pre className="text-[12px] font-mono text-[#d4d4d8] whitespace-pre-wrap">{comparison.raw_prompt_text}</pre>
        </div>
      )}

      {results.length === 0 ? (
        <div className="card-base flex flex-col items-center justify-center py-20 text-center">
          <p className="text-[13px] font-medium text-[#d4d4d8] mb-1">No results yet</p>
          <p className="text-[12px] text-[#9ca3af]">Results appear here when the comparison completes.</p>
        </div>
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${results.length}, minmax(0, 1fr))` }}>
          {results.map(r => (
            <div key={r.id} className={`card-base overflow-hidden ${r.id === best?.id ? "ring-2 ring-[#3b82f6]" : ""}`}>
              <div className="px-4 py-2.5 border-b border-[#2f2f2f] flex items-center justify-between">
                <div>
                  <p className="text-[12px] font-semibold text-[#ededed]">{r.model_id}</p>
                  <p className="text-[10px] text-[#52525b]">{r.invocation_source}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  {r.id === best?.id && <span className="text-[9px] font-semibold text-[#3b82f6] bg-[#0d1b3e] px-1.5 py-0.5 rounded">BEST</span>}
                  {r.composite_score != null && <span className="text-[10px] text-[#6b7280]">{(r.composite_score * 100).toFixed(0)}%</span>}
                  {r.output_text ? <CheckCircle2 className="w-4 h-4 text-[#3b82f6]" /> : <XCircle className="w-4 h-4 text-[#cc4b4b]" />}
                </div>
              </div>
              <div className="p-4">
                {/* Safety / PII badges */}
                {(() => {
                  const rx = r as unknown as { pii_redacted?: boolean; safety_status?: string; raw_output_stored?: boolean };
                  const piiRedacted = !!rx.pii_redacted;
                  const safetyFlagged = rx.safety_status === "flagged";
                  const outputSuppressed = rx.raw_output_stored === false;
                  return (piiRedacted || safetyFlagged || outputSuppressed) ? (
                    <div className="flex gap-2 mb-2 flex-wrap">
                      {piiRedacted && <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded" style={{ background: "rgba(245,158,11,0.15)", color: "#f59e0b" }}>PII Redacted</span>}
                      {safetyFlagged && <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded" style={{ background: "rgba(204,75,75,0.15)", color: "#cc4b4b" }}>Safety Warning</span>}
                      {outputSuppressed && <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded" style={{ background: "rgba(80,80,80,0.3)", color: "#888" }}>Output Redacted by Policy</span>}
                    </div>
                  ) : null;
                })()}
                <p className="text-[12px] text-[#d4d4d8] font-mono whitespace-pre-wrap mb-3 min-h-[80px]">
                  {(r as unknown as { raw_output_stored?: boolean }).raw_output_stored === false
                    ? <span className="text-[#505050] italic">[Output not stored per org policy]</span>
                    : r.output_text ?? <span className="text-[#cc4b4b]">No output</span>}
                </p>
                <div className="flex gap-4 text-[10px] text-[#9ca3af] border-t border-[#2a2a2a] pt-2">
                  {r.latency_ms    != null && <span>{r.latency_ms}ms</span>}
                  {r.input_tokens  != null && <span>{r.input_tokens} in</span>}
                  {r.output_tokens != null && <span>{r.output_tokens} out</span>}
                  {r.cost_usd      != null && <span>${Number(r.cost_usd).toFixed(4)}</span>}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Suggestions section */}
      {comparison.status === "complete" && (
        <div className="mt-6">
          {suggestions.length === 0 && !suggestionsLoading && (
            <div className="flex justify-center">
              <Button
                onClick={handleGetSuggestions}
                disabled={suggestionsLoading}
                className="h-9 text-[12px] gap-2 bg-[#0d1b3e] border border-[#1d3a7a] text-[#3b82f6] hover:bg-[#1a2e5a]"
                variant="outline"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Get prompt suggestions
              </Button>
            </div>
          )}

          {suggestionsLoading && (
            <div className="flex items-center justify-center gap-2 py-6">
              <div className="w-4 h-4 border-2 border-[#3b82f6] border-t-transparent rounded-full animate-spin" />
              <span className="text-[12px] text-[#9ca3af]">Generating suggestions…</span>
            </div>
          )}

          {suggestionsError && (
            <div className="card-base p-4 mt-4 border border-[#4b1a1a]">
              <p className="text-[12px] text-[#cc4b4b]">{suggestionsError}</p>
            </div>
          )}

          {visibleSuggestions.length > 0 && (
            <div className="space-y-4 mt-2">
              <p className="text-[11px] font-semibold text-[#52525b] uppercase tracking-wide">Suggested improvements</p>
              {visibleSuggestions.map((s, i) => (
                <div key={s.id} className="card-base p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-semibold text-[#52525b]">#{i + 1}</span>
                      <span className="text-[10px] text-[#9ca3af]">{Math.round(s.confidence * 100)}% confidence</span>
                      <span className="text-[10px]" style={{ color: tokenDirColor[s.estimated_token_direction] }}>
                        {tokenDirLabel[s.estimated_token_direction]}
                      </span>
                    </div>
                    <button
                      onClick={() => { handleFeedback(s, "dismissed"); }}
                      className="text-[#52525b] hover:text-[#9ca3af]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <p className="text-[12px] text-[#9ca3af] italic">{s.rationale}</p>

                  <div className="bg-[#0a0a0a] rounded p-3">
                    <pre className="text-[11px] font-mono text-[#d4d4d8] whitespace-pre-wrap">{s.revised_prompt_text}</pre>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    {applied.has(s.id) ? (
                      <span className="text-[11px] text-[#3b82f6] flex items-center gap-1">
                        <Check className="w-3 h-3" /> Applied as new version
                      </span>
                    ) : (
                      <Button
                        onClick={() => handleApply(s)}
                        className="h-7 text-[11px] px-3 bg-[#3b82f6] hover:bg-[#2563eb] text-white"
                      >
                        Apply as new version
                      </Button>
                    )}
                    <button
                      onClick={() => handleFeedback(s, "feedback_positive")}
                      className="text-[#52525b] hover:text-[#3b82f6] p-1"
                      title="Good suggestion"
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleFeedback(s, "feedback_negative")}
                      className="text-[#52525b] hover:text-[#cc4b4b] p-1"
                      title="Bad suggestion"
                    >
                      <ThumbsDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
