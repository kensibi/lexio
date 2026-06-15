"use client";

import { useState, useEffect } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Progress } from "@/components/ui/progress";
import { BarChart2 } from "lucide-react";
import { createClient } from "@/lib/supabase";
import type { UsageSummary, Organisation } from "@/types";

const PLAN_LIMITS: Record<string, { apiReqPerMin: number; apiReqPerDay: number; tokensPerMonth: number; comparisonsPerDay: number }> = {
  free:       { apiReqPerMin: 10,  apiReqPerDay: 200,    tokensPerMonth: 500_000,    comparisonsPerDay: 5 },
  pro:        { apiReqPerMin: 60,  apiReqPerDay: 5_000,  tokensPerMonth: 5_000_000,  comparisonsPerDay: 50 },
  team:       { apiReqPerMin: 300, apiReqPerDay: 50_000, tokensPerMonth: 50_000_000, comparisonsPerDay: 500 },
  enterprise: { apiReqPerMin: 1000,apiReqPerDay: 500_000,tokensPerMonth: 500_000_000,comparisonsPerDay: 5000 },
};

function fmtK(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return `${n}`;
}

export default function UsagePage() {
  const [period, setPeriod] = useState<7 | 30 | 90>(30);
  const [usage, setUsage] = useState<UsageSummary[]>([]);
  const [org, setOrg] = useState<Organisation | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const supabase = createClient();
    const since = new Date(Date.now() - period * 86_400_000).toISOString();
    Promise.all([
      supabase.schema("api" as never).from("my_usage_summary").select("*").gte("usage_date" as never, since).order("usage_date" as never, { ascending: false }),
      supabase.schema("api" as never).from("my_organisation").select("*").single(),
    ]).then(([usageRes, orgRes]) => {
      setUsage((usageRes.data ?? []) as UsageSummary[]);
      setOrg((orgRes.data ?? null) as Organisation | null);
      setLoading(false);
    });
  }, [period]);

  const plan = org?.plan ?? "free";
  const limits = PLAN_LIMITS[plan] ?? PLAN_LIMITS.free;

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const monthUsage = usage.filter(r => r.usage_date >= monthStart);
  const totalTokens = monthUsage.reduce((s, r) => s + (r.input_tokens ?? 0) + (r.output_tokens ?? 0), 0);
  const totalCost = monthUsage.reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);
  const tokenPct = Math.min(100, Math.round((totalTokens / limits.tokensPerMonth) * 100));

  const rateLimits = [
    { label: "API req/min",     used: 0,         limit: limits.apiReqPerMin,      pct: 0,       reset: "1 min" },
    { label: "API req/day",     used: 0,         limit: limits.apiReqPerDay,      pct: 0,       reset: "midnight UTC" },
    { label: "Comparisons/day", used: 0,         limit: limits.comparisonsPerDay, pct: 0,       reset: "midnight UTC" },
    { label: "Tokens/month",    used: totalTokens, limit: limits.tokensPerMonth,  pct: tokenPct, reset: `${new Date(now.getFullYear(), now.getMonth() + 1, 1).toLocaleDateString()}` },
  ];

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader
        title="Usage"
        description="Token consumption and cost breakdown"
        action={
          <div className="flex rounded border border-[rgba(255,255,255,0.06)] overflow-hidden">
            {([7, 30, 90] as const).map(p => (
              <button key={p} onClick={() => setPeriod(p)} className={`px-3 py-1 text-[11px] transition-colors ${period === p ? "bg-[#8b5cf6] text-white" : "text-[#7878a0] hover:bg-white/5"}`} style={period !== p ? { background: "rgba(255,255,255,0.04)" } : {}}>
                {p}d
              </button>
            ))}
          </div>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {[
          { label: "Total tokens",   value: totalTokens > 0 ? fmtK(totalTokens) : "—",     sub: "this month" },
          { label: "Total cost",     value: `$${totalCost.toFixed(2)}`,                      sub: "this month" },
          { label: "Plan",           value: plan.charAt(0).toUpperCase() + plan.slice(1),   sub: "current plan" },
          { label: "Token budget",   value: `${tokenPct}%`,  sub: `${fmtK(totalTokens)} / ${fmtK(limits.tokensPerMonth)}`, progress: tokenPct },
        ].map(m => (
          <div key={m.label} className="card-base p-4">
            <p className="text-[10px] font-semibold text-[#7878a0] uppercase tracking-wide mb-2">{m.label}</p>
            <p className="text-[20px] font-semibold text-[#d0d0f0]">{m.value}</p>
            <p className="text-[11px] text-[#7878a0] mt-0.5">{m.sub}</p>
            {m.progress !== undefined && <Progress value={m.progress} className="mt-2 h-1.5" />}
          </div>
        ))}
      </div>

      <div className="card-base p-5 mb-5">
        <h3 className="text-[13px] font-semibold text-[#d0d0f0] mb-1">Token Usage</h3>
        <p className="text-[11px] text-[#7878a0] mb-4">Daily breakdown · input vs output</p>
        {loading ? (
          <div className="flex items-center justify-center min-h-[180px]">
            <div className="w-5 h-5 border-2 border-[#8b5cf6] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : usage.length === 0 ? (
          <div className="flex flex-col items-center justify-center min-h-[180px]">
            <BarChart2 className="w-10 h-10 text-[#3a3a5a] mb-3" />
            <p className="text-[12px] text-[#7878a0]">No usage data for the selected period.</p>
          </div>
        ) : (
          <div className="space-y-1.5">
            {usage.slice(0, 14).map(r => {
              const total = (r.input_tokens ?? 0) + (r.output_tokens ?? 0);
              const pct = limits.tokensPerMonth > 0 ? Math.min(100, (total / limits.tokensPerMonth) * 100) : 0;
              return (
                <div key={r.usage_date} className="flex items-center gap-3 text-[11px]">
                  <span className="w-20 text-[#7878a0] flex-shrink-0">{new Date(r.usage_date).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                  <div className="flex-1 rounded-full h-2" style={{ background: "rgba(255,255,255,0.06)" }}>
                    <div className="bg-[#8b5cf6] h-2 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="w-16 text-right" style={{color:"#d0d0f0"}}>{fmtK(total)}</span>
                  <span className="w-16 text-right text-[#7878a0]">${Number(r.cost_usd).toFixed(4)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {usage.length > 0 && (
        <div className="card-base mb-5">
          <div className="px-4 py-2.5 border-b" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
            <h3 className="text-[12px] font-semibold text-[#d0d0f0]">Cost Breakdown</h3>
            <p className="text-[10px] text-[#7878a0] mt-0.5">Estimated spend per day · sorted by highest cost</p>
          </div>
          <div className="divide-y" style={{ borderColor: "rgba(255,255,255,0.04)" }}>
            {[...usage].sort((a, b) => Number(b.cost_usd) - Number(a.cost_usd)).slice(0, 8).map(r => {
              const pct = totalCost > 0 ? (Number(r.cost_usd) / totalCost) * 100 : 0;
              return (
                <div key={r.usage_date} className="flex items-center gap-4 px-4 py-2.5">
                  <span className="text-[11px] w-24 flex-shrink-0" style={{ color: "#7878a0" }}>
                    {new Date(r.usage_date).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                  </span>
                  <div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.06)" }}>
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: "#8b5cf6" }} />
                  </div>
                  <span className="text-[11px] w-16 text-right font-mono" style={{ color: "#d0d0f0" }}>
                    ${Number(r.cost_usd).toFixed(4)}
                  </span>
                  <span className="text-[10px] w-12 text-right" style={{ color: "#7878a0" }}>
                    {pct.toFixed(1)}%
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="card-base">
        <div className="px-4 py-2.5 border-b" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
          <h3 className="text-[12px] font-semibold text-[#d0d0f0]">Rate Limit Status</h3>
          <p className="text-[10px] text-[#7878a0] mt-0.5">Per-minute and per-day counters are enforced server-side and not exposed via the API.</p>
        </div>
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {rateLimits.map(r => (
            <div key={r.label}>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[12px] text-[#7878a0]">{r.label}</span>
                <span className="text-[11px] text-[#7878a0]">{fmtK(r.used)} / {fmtK(r.limit)}</span>
              </div>
              <div className="w-full rounded-full h-2" style={{ background: "rgba(255,255,255,0.06)" }}>
                <div className="bg-[#8b5cf6] h-2 rounded-full" style={{ width: `${r.pct}%` }} />
              </div>
              <p className="text-[10px] text-[#7878a0] mt-1">Resets: {r.reset}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
