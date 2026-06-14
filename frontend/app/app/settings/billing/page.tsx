"use client";

import { useState, useEffect } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Check } from "lucide-react";
import { createClient } from "@/lib/supabase";
import { callFunction } from "@/lib/api";
import type { Organisation, UsageSummary } from "@/types";

const PLANS = [
  {
    id: "free", name: "Free", price: "$0", period: "/ month forever",
    features: ["10 prompts", "5 comparisons / day", "500K tokens / month", "2 API keys", "1 team member", "7-day history", "LLM eval scoring"],
  },
  {
    id: "pro", name: "Pro", price: "$25", period: "/ month",
    features: ["500 prompts", "50 comparisons / day", "5M tokens / month", "10 API keys", "3 team members", "30-day history", "BYOK support", "Webhooks"],
  },
  {
    id: "team", name: "Team", price: "$599", period: "/ month",
    features: ["Unlimited prompts", "500 comparisons / day", "50M tokens / month", "Unlimited API keys", "25 members included", "1-year history", "Dedicated Slack support", "SLA response time"],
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
  const [upgrading, setUpgrading] = useState(false);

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

  async function handleUpgrade(_planId?: string) {
    setUpgrading(true);
    try {
      const { url } = await callFunction<{ url: string }>("create-billing-portal");
      window.location.href = url;
    } catch (e) {
      alert((e as Error).message);
      setUpgrading(false);
    }
  }

  async function handleManageBilling() {
    setUpgrading(true);
    try {
      const { url } = await callFunction<{ url: string }>("create-billing-portal");
      window.location.href = url;
    } catch (e) {
      alert((e as Error).message);
      setUpgrading(false);
    }
  }

  const plan = org?.plan ?? "free";
  const tokenLimit = org?.monthly_token_limit ?? PLAN_TOKEN_LIMITS[plan] ?? 500_000;
  const totalTokens = usage.reduce((s, r) => s + (r.input_tokens ?? 0) + (r.output_tokens ?? 0), 0);
  const tokenPct = Math.min(100, Math.round((totalTokens / tokenLimit) * 100));

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[400px]">
        <div className="w-6 h-6 border-2 border-[#3b82f6] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader title="Billing" description="Manage your plan and subscription" />

      <div className="card-base p-5 mb-5">
        <div className="flex items-start justify-between mb-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide mb-1" style={{ color: "#606060" }}>Current Plan</p>
            <h2 className="text-[22px] font-semibold capitalize" style={{ color: "#f0f0f0" }}>{plan}</h2>
            <p className="text-[12px]" style={{ color: "#707070" }}>
              {plan === "free" ? "$0 / month forever · No credit card required" : "Billed monthly"}
            </p>
          </div>
          {plan === "free" ? (
            <Button onClick={() => handleUpgrade("pro")} disabled={upgrading} className="h-8 text-[12px] text-white" style={{ background: "#3b82f6" }}>
              {upgrading ? "Loading…" : "Upgrade to Pro"}
            </Button>
          ) : (
            <Button onClick={handleManageBilling} disabled={upgrading} variant="outline" className="h-8 text-[12px]" style={{ borderColor: "#2d2d2d", color: "#c0c0c0" }}>
              {upgrading ? "Loading…" : "Manage billing →"}
            </Button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-4">
          {[
            { label: "Tokens this month", used: fmtK(totalTokens), limit: fmtK(tokenLimit), pct: tokenPct },
            { label: "Prompts", used: String(promptCount), limit: plan === "free" ? "10" : "500+", pct: plan === "free" ? Math.min(100, Math.round((promptCount / 10) * 100)) : 0 },
            { label: "Spend cap", used: org?.token_overage_hard_cap ? "On" : "Off", limit: "", pct: 0 },
          ].map(m => (
            <div key={m.label}>
              <div className="flex justify-between text-[11px] mb-1">
                <span style={{ color: "#707070" }}>{m.label}</span>
                {m.limit ? <span className="font-medium" style={{ color: "#e0e0e0" }}>{m.used} / {m.limit}</span> : <span className="font-medium" style={{ color: "#e0e0e0" }}>{m.used}</span>}
              </div>
              {m.limit && <Progress value={m.pct} className={`h-1.5 ${m.pct >= 80 ? "[&>div]:bg-amber-400" : "[&>div]:bg-[#3b82f6]"}`} />}
            </div>
          ))}
        </div>
      </div>

      <div className="card-base overflow-hidden mb-5">
        <div className="px-4 py-2.5 border-b" style={{ borderColor: "#2d2d2d" }}>
          <h3 className="text-[12px] font-semibold" style={{ color: "#e0e0e0" }}>Plan Comparison</h3>
        </div>
        <div className="grid grid-cols-3 divide-x" style={{ borderColor: "#2d2d2d" }}>
          {PLANS.map(p => (
            <div key={p.id} className="p-5" style={p.id === plan ? { background: "rgba(59,130,246,0.06)" } : {}}>
              <div className="flex items-center justify-between mb-1">
                <h4 className="text-[14px] font-semibold" style={{ color: "#f0f0f0" }}>{p.name}</h4>
                {p.id === plan && (
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded" style={{ background: "rgba(59,130,246,0.15)", color: "#3b82f6" }}>Current</span>
                )}
              </div>
              <p className="text-[18px] font-semibold mb-0.5" style={{ color: "#f0f0f0" }}>{p.price}</p>
              <p className="text-[11px] mb-4" style={{ color: "#606060" }}>{p.period}</p>
              <ul className="space-y-1.5 mb-4">
                {p.features.map(f => (
                  <li key={f} className="flex items-start gap-1.5 text-[11px]" style={{ color: "#c0c0c0" }}>
                    <Check className="w-3 h-3 mt-0.5 flex-shrink-0" style={{ color: "#3b82f6" }} />
                    {f}
                  </li>
                ))}
              </ul>
              {p.id !== plan && (
                <Button onClick={() => handleUpgrade(p.id)} disabled={upgrading} className="w-full h-7 text-[12px] text-white" style={{ background: "#3b82f6" }}>
                  {upgrading ? "Loading…" : `Upgrade to ${p.name}`}
                </Button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="card-base p-5">
        <h3 className="text-[12px] font-semibold mb-1" style={{ color: "#e0e0e0" }}>Invoice History</h3>
        {plan === "free" ? (
          <p className="text-[11px]" style={{ color: "#606060" }}>
            Invoice history is available for Pro and Team plans via the Stripe Customer Portal.{" "}
            <button onClick={() => handleUpgrade("pro")} className="hover:underline" style={{ color: "#3b82f6" }}>Upgrade to access →</button>
          </p>
        ) : (
          <button onClick={handleManageBilling} className="text-[11px] hover:underline" style={{ color: "#3b82f6" }}>
            Open Stripe Customer Portal for invoice history →
          </button>
        )}
      </div>
    </div>
  );
}
