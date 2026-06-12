import Link from "next/link";
import { Zap, GitCompare, DollarSign, TrendingUp, Plus, AlertTriangle, ArrowRight } from "lucide-react";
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
      .limit(8),
  ]);

  type UsageRow = { input_tokens: number; output_tokens: number; cost_usd: number };
  const usage = (usageRes.data ?? []) as UsageRow[];
  const totalTokens = usage.reduce((s, r) => s + (r.input_tokens ?? 0) + (r.output_tokens ?? 0), 0);
  const totalCost = usage.reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);
  const activeCount = activeRes.count ?? 0;
  type CompRow = { id: string; status: string; model_ids: string[]; created_at: string; completed_at: string | null };
  const recent = (recentRes.data ?? []) as CompRow[];

  const metrics = [
    { label: "Tokens this month", value: totalTokens > 0 ? fmtTokens(totalTokens) : "—", sub: "input + output", icon: Zap, color: "#3b82f6" },
    { label: "Monthly cost",      value: totalCost > 0 ? `$${totalCost.toFixed(2)}` : "$0.00", sub: "estimated total", icon: DollarSign, color: "#60a5fa" },
    { label: "Active runs",       value: String(activeCount), sub: "running now", icon: TrendingUp, color: "#f59e0b" },
    { label: "Total comparisons", value: String(recent.length), sub: "last 8 shown", icon: GitCompare, color: "#a78bfa" },
  ];

  const hasRecentFailure = recent[0]?.status === "failed";

  return (
    <div className="p-6 animate-fade-in">
      {/* Page title */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-[20px] font-light tracking-tight" style={{ color: "#f0f0f0" }}>Dashboard</h1>
          <p className="text-[12px] mt-0.5" style={{ color: "#606060" }}>Overview of your organisation's usage and activity</p>
        </div>
        <Link
          href="/app/compare"
          className="flex items-center gap-1.5 h-8 px-4 rounded-md text-[12px] font-medium text-white transition-opacity hover:opacity-90"
          style={{ background: "#3b82f6" }}
        >
          <Plus className="w-3.5 h-3.5" /> New comparison
        </Link>
      </div>

      {/* Regression alert */}
      {hasRecentFailure && (
        <div
          className="mb-5 flex items-center gap-3 px-4 py-3 rounded-lg border animate-fade-in-fast"
          style={{ background: "rgba(245,158,11,0.07)", borderColor: "rgba(245,158,11,0.2)" }}
        >
          <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: "#f59e0b" }} />
          <p className="text-[12px]" style={{ color: "#a0a0a0" }}>
            Most recent comparison <span style={{ color: "#f59e0b" }}>failed</span>.{" "}
            <Link href={`/app/compare/${recent[0].id}`} className="underline" style={{ color: "#3b82f6" }}>View details →</Link>
          </p>
        </div>
      )}

      {/* Hero metrics */}
      <div className="grid grid-cols-4 gap-3 mb-6 stagger">
        {metrics.map(m => {
          const Icon = m.icon;
          return (
            <div
              key={m.label}
              className="animate-fade-in rounded-xl p-5 border"
              style={{ background: "#1e1e1e", borderColor: "#2d2d2d" }}
            >
              <div className="flex items-center justify-between mb-4">
                <span className="text-[11px] font-medium uppercase tracking-widest" style={{ color: "#505050" }}>
                  {m.label}
                </span>
                <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: `${m.color}15` }}>
                  <Icon className="w-3.5 h-3.5" style={{ color: m.color }} />
                </div>
              </div>
              <div className="text-[26px] font-light tracking-tight" style={{ color: "#f0f0f0" }}>{m.value}</div>
              <p className="text-[11px] mt-1" style={{ color: "#505050" }}>{m.sub}</p>
            </div>
          );
        })}
      </div>

      {/* Recent comparisons */}
      <div className="rounded-xl border overflow-hidden" style={{ background: "#1e1e1e", borderColor: "#2d2d2d" }}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b" style={{ borderColor: "#2d2d2d" }}>
          <h3 className="text-[13px] font-medium" style={{ color: "#e0e0e0" }}>Recent Comparisons</h3>
          <Link href="/app/compare" className="flex items-center gap-1 text-[11px] transition-opacity hover:opacity-70" style={{ color: "#3b82f6" }}>
            View all <ArrowRight className="w-3 h-3" />
          </Link>
        </div>

        {recent.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="w-12 h-12 rounded-xl flex items-center justify-center mb-4" style={{ background: "#242424" }}>
              <GitCompare className="w-5 h-5" style={{ color: "#404040" }} />
            </div>
            <p className="text-[13px] font-medium mb-1" style={{ color: "#e0e0e0" }}>No comparisons yet</p>
            <p className="text-[12px] mb-5" style={{ color: "#505050" }}>Run your first comparison to see results here.</p>
            <Link
              href="/app/compare"
              className="flex items-center gap-1.5 px-4 py-2 rounded-md text-[12px] font-medium text-white transition-opacity hover:opacity-90"
              style={{ background: "#3b82f6" }}
            >
              <Plus className="w-3.5 h-3.5" /> New comparison
            </Link>
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr style={{ borderBottom: "1px solid #252525" }}>
                {["Models", "Status", "Created", "Duration"].map(h => (
                  <th key={h} className="px-5 py-2.5 text-left text-[10px] font-semibold uppercase tracking-widest" style={{ color: "#404040" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {recent.map((c) => {
                const dur = c.completed_at
                  ? `${((new Date(c.completed_at).getTime() - new Date(c.created_at).getTime()) / 1000).toFixed(1)}s`
                  : "—";
                return (
                  <tr
                    key={c.id}
                    className="row-hover border-b cursor-pointer"
                    style={{ borderColor: "#212121" }}
                  >
                    <td className="px-5 py-3">
                      <Link href={`/app/compare/${c.id}`} className="text-[12px] font-medium" style={{ color: "#d0d0d0" }}>
                        {(c.model_ids ?? []).join(" · ") || "—"}
                      </Link>
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className="text-[10px] font-medium px-2 py-0.5 rounded-full"
                        style={
                          c.status === "complete" ? { background: "rgba(59,130,246,0.1)", color: "#3b82f6" } :
                          c.status === "failed"   ? { background: "rgba(204,75,75,0.1)", color: "#cc4b4b" } :
                                                    { background: "rgba(245,158,11,0.1)", color: "#f59e0b" }
                        }
                      >
                        {c.status}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-[11px]" style={{ color: "#606060" }}>
                      {new Date(c.created_at).toLocaleString()}
                    </td>
                    <td className="px-5 py-3 text-[11px] font-mono" style={{ color: "#606060" }}>{dur}</td>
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
