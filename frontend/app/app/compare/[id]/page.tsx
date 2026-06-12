"use client";

import { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { RotateCcw, CheckCircle2, XCircle, Link2, Check } from "lucide-react";
import { createClient } from "@/lib/supabase";
import type { Comparison, ComparisonResult } from "@/types";

export default function CompareDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [results, setResults] = useState<ComparisonResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  function handleShare() {
    navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  useEffect(() => {
    if (!id) return;
    const supabase = createClient();
    Promise.all([
      supabase.schema("api" as never).from("my_comparisons").select("*").eq("id" as never, id).single(),
      supabase.schema("api" as never).from("my_comparison_results").select("*").eq("comparison_id" as never, id).order("created_at" as never),
    ]).then(([compRes, resultsRes]) => {
      if (compRes.error) { setError(compRes.error.message); setLoading(false); return; }
      setComparison(compRes.data as Comparison);
      setResults((resultsRes.data ?? []) as ComparisonResult[]);
      setLoading(false);
    });
  }, [id]);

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
                <p className="text-[12px] text-[#d4d4d8] font-mono whitespace-pre-wrap mb-3 min-h-[80px]">{r.output_text ?? <span className="text-[#cc4b4b]">No output</span>}</p>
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
    </div>
  );
}
