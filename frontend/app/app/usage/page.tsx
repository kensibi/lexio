"use client";

import { useEffect, useMemo, useState } from "react";
import { BarChart2, Clock3, DollarSign, Gauge, ShieldCheck } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { createClient } from "@/lib/supabase";
import type { Comparison, ComparisonResult, Organisation, Prompt, PromptVersion, UsageSummary } from "@/types";

const PLAN_LIMITS: Record<string, { apiReqPerMin: number; apiReqPerDay: number; tokensPerMonth: number; comparisonsPerDay: number }> = {
  free:       { apiReqPerMin: 10,   apiReqPerDay: 200,     tokensPerMonth: 500_000,     comparisonsPerDay: 5 },
  pro:        { apiReqPerMin: 60,   apiReqPerDay: 5_000,   tokensPerMonth: 5_000_000,   comparisonsPerDay: 50 },
  team:       { apiReqPerMin: 300,  apiReqPerDay: 50_000,  tokensPerMonth: 50_000_000,  comparisonsPerDay: 500 },
  enterprise: { apiReqPerMin: 1000, apiReqPerDay: 500_000, tokensPerMonth: 500_000_000, comparisonsPerDay: 5000 },
};

function fmtK(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return `${n}`;
}

function dayLabel(date: string) {
  return new Date(date).toLocaleDateString(undefined, { weekday: "short" }).slice(0, 1);
}

function avg(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function formatScore(score: number | null) {
  return score == null ? "-" : `${Math.round(score)}%`;
}

export default function UsagePage() {
  const [period, setPeriod] = useState<7 | 14 | 30>(14);
  const [usage, setUsage] = useState<UsageSummary[]>([]);
  const [org, setOrg] = useState<Organisation | null>(null);
  const [comparisons, setComparisons] = useState<Comparison[]>([]);
  const [results, setResults] = useState<ComparisonResult[]>([]);
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [versions, setVersions] = useState<PromptVersion[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const supabase = createClient();
    const since = new Date(Date.now() - period * 86_400_000).toISOString();
    Promise.all([
      supabase.schema("api" as never).from("my_usage_summary").select("*").gte("usage_date" as never, since).order("usage_date" as never, { ascending: true }),
      supabase.schema("api" as never).from("my_organisation").select("*").single(),
      supabase.schema("api" as never).from("my_comparisons").select("*").gte("created_at" as never, since).order("created_at" as never, { ascending: false }),
      supabase.schema("api" as never).from("my_comparison_results").select("*").gte("created_at" as never, since).order("created_at" as never, { ascending: false }),
      supabase.schema("api" as never).from("my_prompts").select("*"),
      supabase.schema("api" as never).from("my_prompt_versions").select("*"),
    ]).then(([usageRes, orgRes, comparisonsRes, resultsRes, promptsRes, versionsRes]) => {
      setUsage((usageRes.data ?? []) as UsageSummary[]);
      setOrg((orgRes.data ?? null) as Organisation | null);
      setComparisons((comparisonsRes.data ?? []) as Comparison[]);
      setResults((resultsRes.data ?? []) as ComparisonResult[]);
      setPrompts((promptsRes.data ?? []) as Prompt[]);
      setVersions((versionsRes.data ?? []) as PromptVersion[]);
      setLoading(false);
    });
  }, [period]);

  const plan = org?.plan ?? "free";
  const limits = PLAN_LIMITS[plan] ?? PLAN_LIMITS.free;
  const totalTokens = usage.reduce((sum, row) => sum + (row.input_tokens ?? 0) + (row.output_tokens ?? 0), 0);
  const totalCost = usage.reduce((sum, row) => sum + Number(row.cost_usd ?? 0), 0);
  const totalResults = results.length;
  const avgLatency = avg(results.map(row => row.latency_ms).filter((value): value is number => value != null));
  const avgQuality = avg(results
    .map(row => row.composite_score)
    .filter((value): value is number => value != null)
    .map(value => value * 100));
  const tokenPct = Math.min(100, Math.round((totalTokens / limits.tokensPerMonth) * 100));

  const chartRows = useMemo(() => {
    const max = Math.max(...usage.map(row => (row.input_tokens ?? 0) + (row.output_tokens ?? 0)), 1);
    return usage.slice(-14).map(row => {
      const total = (row.input_tokens ?? 0) + (row.output_tokens ?? 0);
      return {
        day: dayLabel(row.usage_date),
        label: new Date(row.usage_date).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
        value: total,
        pct: Math.max(8, Math.round((total / max) * 100)),
      };
    });
  }, [usage]);

  const topPrompts = useMemo(() => {
    const promptIdByVersionId = new Map(versions.map(version => [version.id, version.prompt_id]));
    const promptById = new Map(prompts.map(prompt => [prompt.id, prompt]));
    const comparisonById = new Map(comparisons.map(comparison => [comparison.id, comparison]));
    const counts = new Map<string, number>();

    for (const result of results) {
      const comparison = comparisonById.get(result.comparison_id);
      if (!comparison?.prompt_version_id) continue;
      const promptId = promptIdByVersionId.get(comparison.prompt_version_id);
      if (!promptId) continue;
      counts.set(promptId, (counts.get(promptId) ?? 0) + 1);
    }

    const max = Math.max(...counts.values(), 1);
    return Array.from(counts.entries())
      .map(([promptId, count]) => ({
        name: promptById.get(promptId)?.slug ?? promptById.get(promptId)?.name ?? "Unknown prompt",
        count,
        pct: Math.max(6, Math.round((count / max) * 100)),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [comparisons, prompts, results, versions]);

  const rateLimits = [
    { label: "API req/min", used: 0, limit: limits.apiReqPerMin, pct: 0, reset: "1 min" },
    { label: "API req/day", used: totalResults, limit: limits.apiReqPerDay, pct: Math.min(100, Math.round((totalResults / limits.apiReqPerDay) * 100)), reset: "midnight UTC" },
    { label: "Comparisons/day", used: comparisons.length, limit: limits.comparisonsPerDay, pct: Math.min(100, Math.round((comparisons.length / limits.comparisonsPerDay) * 100)), reset: "midnight UTC" },
    { label: "Tokens/month", used: totalTokens, limit: limits.tokensPerMonth, pct: tokenPct, reset: "month end" },
  ];

  return (
    <div className="min-h-full animate-fade-in">
      <div className="flex flex-col gap-4 border-b px-4 py-5 sm:px-7 lg:flex-row lg:items-center lg:justify-between" style={{ borderColor: "var(--panel-border)" }}>
        <div>
          <h1 className="text-[20px] font-bold tracking-tight text-foreground">Analytics</h1>
          <p className="mt-1 text-[13px]" style={{ color: "var(--text-soft)" }}>
            Request volume, latency, cost and quality across all prompts.
          </p>
        </div>
        <div className="flex w-fit rounded-[7px] border p-1" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
          {([7, 14, 30] as const).map(value => (
            <button
              key={value}
              type="button"
              onClick={() => setPeriod(value)}
              className="rounded-[5px] px-3 py-1.5 text-[11px] font-semibold transition-colors"
              style={{
                background: period === value ? "rgba(0,212,168,0.10)" : "transparent",
                color: period === value ? "#00d4a8" : "var(--text-soft)",
              }}
            >
              {value}d
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 border-b p-4 sm:grid-cols-2 sm:p-7 lg:grid-cols-4" style={{ borderColor: "var(--panel-border)" }}>
        {[
          { label: "Comparison results", value: String(totalResults), sub: `last ${period} days`, icon: BarChart2, accent: "#e8f0ff" },
          { label: "Avg latency", value: avgLatency == null ? "-" : `${Math.round(avgLatency)}ms`, sub: "from result rows", icon: Clock3, accent: "#e8f0ff" },
          { label: "Total cost", value: `$${totalCost.toFixed(2)}`, sub: "from usage summary", icon: DollarSign, accent: "#f59e0b" },
          { label: "Quality score", value: formatScore(avgQuality), sub: avgQuality == null ? "no scored results" : "avg composite score", icon: Gauge, accent: "#00d4a8" },
        ].map(metric => {
          const Icon = metric.icon;
          return (
            <div key={metric.label} className="rounded-[9px] border p-4" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[12px]" style={{ color: "var(--text-soft)" }}>{metric.label}</span>
                <Icon className="h-4 w-4" style={{ color: metric.accent }} />
              </div>
              <div className="font-mono text-[24px] font-bold leading-none" style={{ color: metric.accent }}>
                {loading ? "-" : metric.value}
              </div>
              <p className="mt-2 font-mono text-[11px]" style={{ color: "var(--text-subtle)" }}>
                {metric.sub}
              </p>
            </div>
          );
        })}
      </div>

      <div className="grid gap-5 p-4 sm:p-7 xl:grid-cols-[1fr_320px]">
        <section className="rounded-[10px] border p-5" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
          <div className="mb-5">
            <h2 className="text-[14px] font-semibold text-foreground">Token Volume</h2>
            <p className="mt-1 text-[12px]" style={{ color: "var(--text-soft)" }}>Daily input + output tokens - last {Math.min(period, 14)} days</p>
          </div>
          {loading ? (
            <div className="grid min-h-[150px] place-items-center">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#00d4a8] border-t-transparent" />
            </div>
          ) : chartRows.length === 0 ? (
            <div className="grid min-h-[150px] place-items-center text-[12px]" style={{ color: "var(--text-soft)" }}>
              No usage data for this period.
            </div>
          ) : (
            <div className="flex h-[160px] items-end gap-2">
              {chartRows.map((bar, index) => (
                <div key={`${bar.label}-${index}`} className="flex h-full min-w-0 flex-1 flex-col items-center gap-2">
                  <div className="flex w-full flex-1 items-end">
                    <div
                      className="w-full rounded-t-[3px] transition-colors hover:bg-primary/50"
                      style={{ height: `${bar.pct}%`, background: "rgba(0,212,168,0.28)" }}
                      title={`${bar.label}: ${fmtK(bar.value)} tokens`}
                    />
                  </div>
                  <span className="font-mono text-[9px]" style={{ color: "var(--text-subtle)" }}>{bar.day}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <aside className="rounded-[10px] border p-5" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
          <div className="mb-5">
            <h2 className="text-[14px] font-semibold text-foreground">Top Prompts</h2>
            <p className="mt-1 text-[12px]" style={{ color: "var(--text-soft)" }}>By comparison result count</p>
          </div>
          {topPrompts.length === 0 ? (
            <div className="grid min-h-[130px] place-items-center text-center text-[12px]" style={{ color: "var(--text-soft)" }}>
              No prompt-linked comparison results for this period.
            </div>
          ) : (
            <div className="space-y-4">
              {topPrompts.map((prompt, index) => (
                <div key={prompt.name} className="flex items-center gap-3">
                  <span className="w-4 text-right font-mono text-[11px]" style={{ color: "var(--text-subtle)" }}>{index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <span className="truncate font-mono text-[11px] text-foreground">{prompt.name}</span>
                      <span className="font-mono text-[11px]" style={{ color: "var(--text-soft)" }}>{prompt.count}</span>
                    </div>
                    <div className="h-1 rounded-full" style={{ background: "var(--layer-highest)" }}>
                      <div className="h-1 rounded-full bg-primary" style={{ width: `${prompt.pct}%` }} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      <div className="grid gap-5 px-4 pb-7 sm:px-7 xl:grid-cols-[1fr_320px]">
        <section className="rounded-[10px] border" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
          <div className="border-b px-5 py-4" style={{ borderColor: "var(--panel-border)" }}>
            <h2 className="text-[14px] font-semibold text-foreground">Cost Breakdown</h2>
            <p className="mt-1 text-[12px]" style={{ color: "var(--text-soft)" }}>Estimated spend per day</p>
          </div>
          {usage.length === 0 ? (
            <div className="grid min-h-[150px] place-items-center text-[12px]" style={{ color: "var(--text-soft)" }}>
              No cost data for this period.
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: "var(--panel-border)" }}>
              {[...usage].sort((a, b) => Number(b.cost_usd) - Number(a.cost_usd)).slice(0, 8).map((row, index) => {
                const cost = Number(row.cost_usd ?? 0);
                const pct = totalCost > 0 ? Math.max(3, (cost / totalCost) * 100) : 0;
                return (
                  <div key={`${row.usage_date}-${index}`} className="flex items-center gap-4 px-5 py-3">
                    <span className="w-24 flex-none text-[11px]" style={{ color: "var(--text-soft)" }}>
                      {new Date(row.usage_date).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                    </span>
                    <div className="h-1.5 flex-1 rounded-full" style={{ background: "var(--layer-highest)" }}>
                      <div className="h-1.5 rounded-full bg-primary" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="w-16 text-right font-mono text-[11px] text-foreground">${cost.toFixed(4)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <aside className="rounded-[10px] border p-5" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
          <div className="mb-5 flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 text-primary" />
            <div>
              <h2 className="text-[14px] font-semibold text-foreground">Rate Limits</h2>
              <p className="mt-1 text-[12px]" style={{ color: "var(--text-soft)" }}>{plan} plan status</p>
            </div>
          </div>
          <div className="space-y-4">
            {rateLimits.map(limit => (
              <div key={limit.label}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[12px]" style={{ color: "var(--text-soft)" }}>{limit.label}</span>
                  <span className="font-mono text-[11px]" style={{ color: "var(--text-soft)" }}>{fmtK(limit.used)} / {fmtK(limit.limit)}</span>
                </div>
                <Progress value={limit.pct} className="h-1.5" />
                <p className="mt-1 text-[10px]" style={{ color: "var(--text-subtle)" }}>Resets: {limit.reset}</p>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
