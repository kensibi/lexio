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
    { label: "Tokens this month", value: totalTokens > 0 ? fmtTokens(totalTokens) : "—", sub: "input + output", icon: Zap, color: "var(--primary)" },
    { label: "Monthly cost",      value: totalCost > 0 ? `$${totalCost.toFixed(2)}` : "$0.00", sub: "estimated total", icon: DollarSign, color: "var(--secondary)" },
    { label: "Active runs",       value: String(activeCount), sub: "running now", icon: TrendingUp, color: "var(--chart-3)" },
    { label: "Total comparisons", value: String(recent.length), sub: "last 8 shown", icon: GitCompare, color: "var(--chart-5)" },
  ];

  const hasRecentFailure = recent[0]?.status === "failed";

  return (
    <div className="p-4 sm:p-8 animate-fade-in max-w-7xl mx-auto">
      {/* Page title */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-8">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Dashboard</h1>
          <p className="text-[14px] mt-1 text-muted-foreground">System performance and recent activity</p>
        </div>
        <Link
          href="/app/compare"
          className="flex items-center gap-2 h-10 px-5 rounded-lg text-[13px] font-bold text-primary-foreground bg-primary shadow-lg shadow-primary/10 transition-all hover:opacity-90 active:scale-[0.98] self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" /> New comparison
        </Link>
      </div>

      {/* Hero metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8 stagger">
        {metrics.map(m => {
          const Icon = m.icon;
          return (
            <div
              key={m.label}
              className="card-base p-6 border border-border/50 group"
            >
              <div className="flex items-center justify-between mb-4">
                <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-muted-foreground/70">
                  {m.label}
                </span>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center transition-colors group-hover:bg-primary/10" style={{ background: `color-mix(in srgb, ${m.color}, transparent 85%)` }}>
                  <Icon className="w-4 h-4" style={{ color: m.color }} />
                </div>
              </div>
              <div className="text-3xl font-bold tracking-tight text-foreground">{m.value}</div>
              <p className="text-[12px] mt-1.5 text-muted-foreground/60">{m.sub}</p>
            </div>
          );
        })}
      </div>

      {/* Regression alert */}
      {hasRecentFailure && (
        <div
          className="mb-8 flex items-center gap-4 px-5 py-4 rounded-xl border border-destructive/20 bg-destructive/5 animate-fade-in-fast"
        >
          <AlertTriangle className="w-5 h-5 text-destructive" />
          <div className="flex-1">
            <p className="text-[13px] font-medium text-foreground">
              Most recent comparison failed.
            </p>
            <p className="text-[12px] text-muted-foreground mt-0.5">Please check your configuration or model availability.</p>
          </div>
          <Link href={`/app/compare/${recent[0].id}`} className="text-[13px] font-bold text-primary hover:underline">View details →</Link>
        </div>
      )}

      {/* Recent comparisons */}
      <div className="card-base overflow-hidden border border-border/30">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border/30 bg-layer-low/30">
          <h3 className="text-[14px] font-bold tracking-tight text-foreground">Recent Comparisons</h3>
          <Link href="/app/compare" className="flex items-center gap-1.5 text-[12px] font-bold text-primary hover:text-primary/80 transition-colors">
            View all activity <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {recent.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 text-center">
            <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-6 bg-layer-high border border-border/50">
              <GitCompare className="w-8 h-8 text-muted-foreground/30" />
            </div>
            <p className="text-base font-bold text-foreground mb-2">No comparisons found</p>
            <p className="text-[14px] text-muted-foreground mb-8 max-w-sm">Start your first A/B test or model benchmark to see metrics here.</p>
            <Link
              href="/app/compare"
              className="flex items-center gap-2 px-6 py-2.5 rounded-lg text-[13px] font-bold text-primary border border-primary/20 hover:bg-primary/5 transition-all"
            >
              <Plus className="w-4 h-4" /> Start Comparing
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-layer-lowest/30">
                  {["Models", "Status", "Timestamp", "Latency"].map(h => (
                    <th key={h} className="px-6 py-3 text-left text-[11px] font-bold uppercase tracking-[0.1em] text-muted-foreground/50">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/20">
                {recent.map((c) => {
                  const dur = c.completed_at
                    ? `${((new Date(c.completed_at).getTime() - new Date(c.created_at).getTime()) / 1000).toFixed(1)}s`
                    : "—";
                  return (
                    <tr
                      key={c.id}
                      className="group transition-colors hover:bg-layer-high/20"
                    >
                      <td className="px-6 py-4">
                        <Link href={`/app/compare/${c.id}`} className="text-[13px] font-semibold text-foreground/90 group-hover:text-primary transition-colors">
                          {(c.model_ids ?? []).join(" · ") || "—"}
                        </Link>
                      </td>
                      <td className="px-6 py-4">
                        <span
                          className={`text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider ${
                            c.status === "complete" ? "bg-primary/10 text-primary" :
                            c.status === "failed"   ? "bg-destructive/10 text-destructive" :
                                                      "bg-chart-3/10 text-chart-3"
                          }`}
                        >
                          {c.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-[12px] text-muted-foreground font-medium">
                        {new Date(c.created_at).toLocaleString()}
                      </td>
                      <td className="px-6 py-4 text-[12px] font-mono text-muted-foreground/80">{dur}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
