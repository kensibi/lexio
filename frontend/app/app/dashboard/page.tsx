import Link from "next/link";
import { Zap, Activity, GitCompare, DollarSign, Plus, AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { MetricCard } from "@/components/dashboard/MetricCard";
import { createClient } from "@/lib/supabase-server";

function fmtTokens(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
}

export default async function DashboardPage() {
  const supabase = await createClient();
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

  const [usageRes, activeRes, recentRes] = await Promise.all([
    supabase.schema("api" as never).from("my_usage_summary")
      .select("input_tokens, output_tokens, cost_usd")
      .gte("usage_date" as never, monthStart),
    supabase.schema("api" as never).from("my_comparisons")
      .select("id", { count: "exact", head: true })
      .in("status" as never, ["pending", "running"]),
    supabase.schema("api" as never).from("my_comparisons")
      .select("id, status, model_ids, created_at, completed_at")
      .order("created_at" as never, { ascending: false })
      .limit(5),
  ]);

  type UsageRow = { input_tokens: number; output_tokens: number; cost_usd: number };
  const usage = (usageRes.data ?? []) as UsageRow[];
  const totalTokens = usage.reduce((s, r) => s + (r.input_tokens ?? 0) + (r.output_tokens ?? 0), 0);
  const totalCost = usage.reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);
  const activeCount = activeRes.count ?? 0;
  type CompRow = { id: string; status: string; model_ids: string[]; created_at: string; completed_at: string | null };
  const recent = (recentRes.data ?? []) as CompRow[];

  // Detect regression: last two complete comparisons where latest has lower avg score
  const lastTwo = recent.filter(c => c.status === "complete").slice(0, 2);
  const hasRegression = false; // score data fetched per-comparison; flag for future

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader title="Dashboard" description="Overview of your organisation's usage and activity" />

      {recent.length >= 2 && recent[0].status === "failed" && (
        <div className="mb-5 flex items-center gap-3 px-4 py-3 rounded-lg border" style={{ background: "rgba(245,158,11,0.08)", borderColor: "rgba(245,158,11,0.25)" }}>
          <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: "#f59e0b" }} />
          <p className="text-[12px]" style={{ color: "#d4d4d8" }}>
            Your most recent comparison <span style={{ color: "#f59e0b" }}>failed</span>.{" "}
            <Link href={`/app/compare/${recent[0].id}`} className="underline hover:opacity-80" style={{ color: "#3ecf8e" }}>View details →</Link>
          </p>
        </div>
      )}

      <div className="grid grid-cols-4 gap-4 mb-6">
        <MetricCard label="Tokens this month" value={totalTokens > 0 ? fmtTokens(totalTokens) : "—"} icon={Zap} subtitle={totalTokens > 0 ? "input + output" : "No data yet"} />
        <MetricCard label="Monthly cost" value={totalCost > 0 ? `$${totalCost.toFixed(2)}` : "$0.00"} icon={DollarSign} subtitle="Estimated total" />
        <MetricCard label="Active comparisons" value={String(activeCount)} icon={GitCompare} subtitle="Running right now" />
        <MetricCard label="Comparisons run" value={String(recent.length > 0 ? "See below" : "0")} icon={Activity} subtitle="Last 5 shown" />
      </div>

      <div className="card-base">
        <div className="flex items-center justify-between px-5 py-3 border-b border-[#2f2f2f]">
          <h3 className="text-[13px] font-semibold text-[#ededed]">Recent Comparisons</h3>
          <Link href="/app/compare" className="text-[11px] text-[#3ecf8e] hover:underline">View all →</Link>
        </div>
        {recent.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 text-center">
            <div className="w-10 h-10 rounded-full bg-[#2a2a2a] flex items-center justify-center mb-3">
              <GitCompare className="w-5 h-5 text-[#52525b]" />
            </div>
            <p className="text-[13px] font-medium text-[#d4d4d8] mb-1">No comparisons yet</p>
            <p className="text-[12px] text-[#52525b] mb-4">Run your first comparison to see results here.</p>
            <Link href="/app/compare" className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#3ecf8e] text-white text-[12px] hover:bg-[#2db97d] transition-colors">
              <Plus className="w-3.5 h-3.5" /> New comparison
            </Link>
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-[#2f2f2f]">
                {["Models", "Status", "Created", "Duration"].map(h => (
                  <th key={h} className="px-4 py-2.5 text-left text-[10px] font-semibold text-[#52525b] uppercase tracking-wide">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {recent.map((c, i) => {
                const dur = c.completed_at
                  ? `${((new Date(c.completed_at).getTime() - new Date(c.created_at).getTime()) / 1000).toFixed(1)}s`
                  : "—";
                return (
                  <tr key={c.id} className={`border-b border-[#2a2a2a] hover:bg-[#2a2a2a] ${i % 2 === 0 ? "" : "bg-[#1e1e1e]"}`}>
                    <td className="px-4 py-3 text-[12px] text-[#d4d4d8]">{(c.model_ids ?? []).join(", ") || "—"}</td>
                    <td className="px-4 py-3">
                      <span className={`text-[11px] px-2 py-0.5 rounded ${
                        c.status === "complete" ? "bg-[#0d2b1e] text-[#3ecf8e]" :
                        c.status === "failed"   ? "bg-[#2d1a1a] text-[#cc4b4b]" :
                                                  "bg-[#2d2510] text-[#f59e0b]"
                      }`}>{c.status}</span>
                    </td>
                    <td className="px-4 py-3 text-[11px] text-[#71717a]">{new Date(c.created_at).toLocaleString()}</td>
                    <td className="px-4 py-3 text-[11px] text-[#71717a]">{dur}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
