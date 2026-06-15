"use client";

import { useState, useEffect } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Progress } from "@/components/ui/progress";
import { Check } from "lucide-react";
import { createClient } from "@/lib/supabase";
import type { Organisation, UsageSummary } from "@/types";

const PLANS = [
  {
    id: "free", name: "Free", price: "$0", period: "/ month forever",
    features: ["Prompt library", "Prompt comparisons", "LLM eval scoring", "BYOK provider keys", "API keys", "Team workspace", "Limited prompt evaluation invocations"],
  },
  {
    id: "pro", name: "Pro", price: "Paused", period: "",
    features: ["Higher prompt evaluation limits", "More monthly tokens", "Expanded comparison capacity", "Longer history"],
  },
  {
    id: "team", name: "Team", price: "Paused", period: "",
    features: ["Team-scale prompt evaluation limits", "Higher monthly tokens", "Expanded workspace capacity", "Support options"],
  },
];

const PLAN_TOKEN_LIMITS: Record<string, number> = {
  free: 500_000, pro: 5_000_000, team: 50_000_000, enterprise: 500_000_000,
};

function fmtK(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return `${n}`;
}

export default function BillingPage() {
  const [org, setOrg] = useState<Organisation | null>(null);
  const [usage, setUsage] = useState<UsageSummary[]>([]);
  const [promptCount, setPromptCount] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const supabase = createClient();
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    Promise.all([
      supabase.schema("api" as never).from("my_organisation").select("*").single(),
      supabase.schema("api" as never).from("my_usage_summary").select("input_tokens, output_tokens").gte("usage_date" as never, monthStart),
      supabase.schema("api" as never).from("my_prompts").select("id", { count: "exact", head: true }),
    ]).then(([orgRes, usageRes, promptsRes]) => {
      setOrg((orgRes.data ?? null) as Organisation | null);
      setUsage((usageRes.data ?? []) as UsageSummary[]);
      setPromptCount(promptsRes.count ?? 0);
      setLoading(false);
    });
  }, []);

  const plan = org?.plan ?? "free";
  const tokenLimit = org?.monthly_token_limit ?? PLAN_TOKEN_LIMITS[plan] ?? 500_000;
  const totalTokens = usage.reduce((s, r) => s + (r.input_tokens ?? 0) + (r.output_tokens ?? 0), 0);
  const tokenPct = Math.min(100, Math.round((totalTokens / tokenLimit) * 100));

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[400px]">
        <div className="w-6 h-6 border-2 border-[#8b5cf6] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader title="Billing" description="Free tier is active while paid plan selection is paused" />

      <div className="card-base p-5 mb-5">
        <div className="flex items-start justify-between mb-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide mb-1" style={{ color: "#606080" }}>Current Plan</p>
            <h2 className="text-[22px] font-semibold capitalize" style={{ color: "#eeeeff" }}>{plan}</h2>
            <p className="text-[12px]" style={{ color: "#7878a0" }}>
              $0 / month · BYOK and workspace features are available · Prompt evaluations remain usage-limited
            </p>
          </div>
          <span className="text-[11px] font-medium px-2 py-1 rounded border" style={{ color: "#a78bfa", borderColor: "rgba(139,92,246,0.25)", background: "rgba(139,92,246,0.08)" }}>
            Plan selection paused
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[
            { label: "Tokens this month", used: fmtK(totalTokens), limit: fmtK(tokenLimit), pct: tokenPct },
            { label: "Prompts", used: String(promptCount), limit: "", pct: 0 },
            { label: "Spend cap", used: org?.token_overage_hard_cap ? "On" : "Off", limit: "", pct: 0 },
          ].map(m => (
            <div key={m.label}>
              <div className="flex justify-between text-[11px] mb-1">
                <span style={{ color: "#7878a0" }}>{m.label}</span>
                {m.limit ? <span className="font-medium" style={{ color: "#d0d0f0" }}>{m.used} / {m.limit}</span> : <span className="font-medium" style={{ color: "#d0d0f0" }}>{m.used}</span>}
              </div>
              {m.limit && <Progress value={m.pct} className={`h-1.5 ${m.pct >= 80 ? "[&>div]:bg-amber-400" : "[&>div]:bg-[#8b5cf6]"}`} />}
            </div>
          ))}
        </div>
      </div>

      <div className="card-base overflow-hidden mb-5">
        <div className="px-4 py-2.5 border-b" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
          <h3 className="text-[12px] font-semibold" style={{ color: "#d0d0f0" }}>Plan Availability</h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
          {PLANS.map(p => (
            <div key={p.id} className="p-5" style={p.id === plan ? { background: "rgba(139,92,246,0.06)" } : {}}>
              <div className="flex items-center justify-between mb-1">
                <h4 className="text-[14px] font-semibold" style={{ color: "#eeeeff" }}>{p.name}</h4>
                {p.id === plan && (
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded" style={{ background: "rgba(139,92,246,0.15)", color: "#8b5cf6" }}>Current</span>
                )}
              </div>
              <p className="text-[18px] font-semibold mb-0.5" style={{ color: "#eeeeff" }}>{p.price}</p>
              <p className="text-[11px] mb-4" style={{ color: "#606080" }}>{p.period}</p>
              <ul className="space-y-1.5 mb-4">
                {p.features.map(f => (
                  <li key={f} className="flex items-start gap-1.5 text-[11px]" style={{ color: "#c0c0e0" }}>
                    <Check className="w-3 h-3 mt-0.5 flex-shrink-0" style={{ color: "#8b5cf6" }} />
                    {f}
                  </li>
                ))}
              </ul>
              {p.id !== "free" && (
                <span className="block w-full h-7 rounded border text-center leading-7 text-[12px]" style={{ borderColor: "rgba(255,255,255,0.06)", color: "#7878a0" }}>
                  Not selectable
                </span>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="card-base p-5">
        <h3 className="text-[12px] font-semibold mb-1" style={{ color: "#d0d0f0" }}>Billing Status</h3>
        <p className="text-[11px]" style={{ color: "#606080" }}>
          No subscription action is available in the UI right now. Usage is limited by free-tier prompt evaluation quotas.
        </p>
      </div>
    </div>
  );
}
