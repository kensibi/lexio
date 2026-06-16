"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase";
import { LexioLogo } from "@/components/layout/LexioLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Braces,
  CheckCircle2,
  ChevronRight,
  FlaskConical,
  Gauge,
  GitBranch,
  GitCompare,
  Rocket,
  Shield,
  Zap,
} from "lucide-react";

const leftFeatures = [
  { icon: Shield, text: "Prompts encrypted in Supabase Vault (AES-256)" },
  { icon: GitCompare, text: "Compare any LLM side-by-side" },
  { icon: Zap, text: "LLM-as-judge quality scoring" },
  { icon: GitBranch, text: "Regression gates for CI/CD" },
];

const workflowNodes = [
  {
    icon: Braces,
    title: "Prompt change",
    detail: "Versioned in Lexio",
    metric: "v18",
  },
  {
    icon: FlaskConical,
    title: "Model compare",
    detail: "Run A/B outputs",
    metric: "3 runs",
  },
  {
    icon: Gauge,
    title: "Judge score",
    detail: "Quality and cost",
    metric: "92%",
  },
  {
    icon: Shield,
    title: "CI gate",
    detail: "Block regressions",
    metric: "pass",
  },
] as const;

function WorkflowCanvas() {
  return (
    <div
      className="relative overflow-hidden rounded-2xl border p-4 shadow-2xl"
      style={{
        background:
          "linear-gradient(135deg, color-mix(in srgb, var(--card) 88%, transparent), color-mix(in srgb, var(--layer-low) 84%, transparent))",
        borderColor: "var(--panel-border)",
        boxShadow: "var(--shadow-elevated)",
      }}
    >
      <div
        className="absolute inset-0 opacity-80"
        style={{
          backgroundImage:
            "linear-gradient(var(--canvas-grid) 1px, transparent 1px), linear-gradient(90deg, var(--canvas-grid) 1px, transparent 1px)",
          backgroundSize: "36px 36px",
        }}
      />
      <div className="relative z-10 flex items-center justify-between gap-3 border-b pb-3" style={{ borderColor: "var(--panel-border)" }}>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest text-primary">Workflow canvas</p>
          <h3 className="mt-1 text-sm font-semibold text-foreground">Ship prompts through CI/CD</h3>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border px-2.5 py-1" style={{ borderColor: "rgba(52,211,153,0.25)", background: "rgba(52,211,153,0.08)" }}>
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">live gate</span>
        </div>
      </div>

      <div className="relative z-10 mt-4 grid gap-2">
        {workflowNodes.map((node, index) => {
          const Icon = node.icon;

          return (
            <div key={node.title} className="relative">
              <div
                className="flex items-center gap-3 rounded-xl border p-2.5"
                style={{
                  background: "color-mix(in srgb, var(--card) 86%, transparent)",
                  borderColor: "var(--panel-border)",
                }}
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold text-foreground">{node.title}</p>
                  <p className="truncate text-[11px]" style={{ color: "var(--text-soft)" }}>{node.detail}</p>
                </div>
                <span className="rounded-md border px-2 py-1 text-[10px] font-bold uppercase text-primary" style={{ borderColor: "rgba(139,92,246,0.22)", background: "rgba(139,92,246,0.08)" }}>
                  {node.metric}
                </span>
              </div>
              {index < workflowNodes.length - 1 && (
                <div className="ml-[26px] h-2 w-px" style={{ background: "var(--panel-border)" }} />
              )}
            </div>
          );
        })}
      </div>

      <div className="relative z-10 mt-4 flex items-center justify-between rounded-xl border p-2.5" style={{ borderColor: "rgba(52,211,153,0.22)", background: "rgba(52,211,153,0.08)" }}>
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          <span className="text-[12px] font-semibold text-foreground">Regression check passed</span>
        </div>
        <Rocket className="h-4 w-4 text-emerald-400" />
      </div>
    </div>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const supabase = createClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [githubLoading, setGithubLoading] = useState(false);

  async function handleGitHub() {
    setGithubLoading(true);
    setError(null);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "github",
      options: { redirectTo: `${location.origin}/app/dashboard` },
    });
    if (error) { setError(error.message); setGithubLoading(false); }
  }

  async function handleEmail(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setError(error.message);
      setLoading(false);
    } else {
      router.push("/app/dashboard");
    }
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      {/* Left panel - product showcase (hidden on mobile) */}
      <div className="hidden lg:flex h-dvh min-h-0 flex-col justify-between w-[480px] xl:w-[500px] flex-shrink-0 p-7 xl:p-8 relative z-10 border-r overflow-hidden" style={{ background: "var(--auth-panel-bg)", borderColor: "var(--panel-border)" }}>
        <div className="min-h-0">
          <LexioLogo size="md" />
          <div className="mt-7 xl:mt-8">
            <h2 className="text-[26px] xl:text-3xl font-bold text-foreground leading-tight mb-3">
              The prompt intelligence<br />
              <span className="gradient-text">platform for AI teams</span>
            </h2>
            <p className="text-sm leading-relaxed mb-5 xl:mb-6" style={{ color: "var(--text-soft)" }}>
              Your prompts are valuable IP — Lexio keeps them AES-256 encrypted in Vault. Version, compare, and ship with confidence.
            </p>
            <WorkflowCanvas />
            <div className="mt-4 grid gap-2">
              {leftFeatures.map(f => {
                const Icon = f.icon;
                return (
                  <div key={f.text} className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: "rgba(139,92,246,0.1)", border: "1px solid rgba(139,92,246,0.2)" }}>
                      <Icon className="w-3.5 h-3.5" style={{ color: "#a78bfa" }} />
                    </div>
                    <span className="text-[13px]" style={{ color: "var(--text-soft)" }}>{f.text}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        {/* Mini testimonial / badge */}
        <div className="mt-4 p-3 rounded-xl" style={{ background: "color-mix(in srgb, var(--card) 70%, transparent)", border: "1px solid var(--panel-border)" }}>
          <div className="flex items-center gap-1.5 mb-1.5">
            {[...Array(5)].map((_, i) => (
              <svg key={i} className="w-3 h-3" viewBox="0 0 12 12" fill="#f59e0b"><path d="M6 1l1.5 3 3.5.5-2.5 2.5.5 3.5L6 9 3 10.5l.5-3.5L1 4.5 4.5 4z"/></svg>
            ))}
          </div>
          <p className="text-xs leading-relaxed" style={{ color: "var(--text-soft)" }}>&ldquo;Lexio cut our prompt iteration cycle from days to hours.&rdquo;</p>
          <p className="text-[10px] mt-1.5" style={{ color: "var(--text-subtle)" }}>Engineering lead at a Y Combinator startup</p>
        </div>
      </div>

      {/* Right panel - form */}
      <div className="flex-1 flex min-w-0 flex-col items-center justify-center p-4 sm:p-6 relative z-10 overflow-hidden">
        {/* Mobile logo */}
        <div className="lg:hidden mb-5 sm:mb-8">
          <LexioLogo size="md" />
        </div>

        <div className="w-full max-w-[400px]">
          <div className="mb-5 sm:mb-8">
            <h1 className="text-2xl font-bold text-foreground mb-2">Welcome back</h1>
            <p className="text-sm" style={{ color: "var(--text-soft)" }}>Sign in to your Lexio account.</p>
          </div>

          {error && (
            <div className="mb-5 px-4 py-3 rounded-xl text-sm" style={{ background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", color: "#fca5a5" }}>
              {error}
            </div>
          )}

          <Button
            onClick={handleGitHub}
            disabled={githubLoading}
            className="w-full mb-4 sm:mb-5 h-11 text-sm font-medium rounded-xl flex items-center justify-center gap-2.5 transition-all hover:opacity-90"
            style={{ background: "var(--layer-low)", border: "1px solid var(--panel-border)", color: "var(--foreground)" }}
          >
            <GitBranch className="w-4 h-4" />
            {githubLoading ? "Redirecting…" : "Continue with GitHub"}
          </Button>

          <div className="relative my-4 sm:my-5">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t" style={{ borderColor: "var(--panel-border)" }} />
            </div>
            <div className="relative flex justify-center">
              <span className="px-3 text-[11px] uppercase tracking-widest" style={{ background: "var(--auth-separator-bg)", color: "var(--text-subtle)" }}>or continue with email</span>
            </div>
          </div>

          <form onSubmit={handleEmail} className="space-y-3.5 sm:space-y-4">
            <div>
              <Label className="text-xs font-medium mb-1.5 block" style={{ color: "var(--text-soft)" }}>Email address</Label>
              <Input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="you@company.com"
                required
                className="h-11 text-sm rounded-xl"
                style={{ background: "var(--card)", borderColor: "var(--input)", color: "var(--foreground)" }}
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <Label className="text-xs font-medium" style={{ color: "var(--text-soft)" }}>Password</Label>
                <Link href="/reset-password" className="text-[11px] transition-colors hover:text-primary" style={{ color: "var(--text-soft)" }}>
                  Forgot password?
                </Link>
              </div>
              <Input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                className="h-11 text-sm rounded-xl"
                style={{ background: "var(--card)", borderColor: "var(--input)", color: "var(--foreground)" }}
              />
            </div>
            <Button
              type="submit"
              disabled={loading}
              className="w-full h-11 text-sm font-bold text-white rounded-xl transition-all hover:opacity-90 hover:scale-[1.01] active:scale-[0.99]"
              style={{ background: "linear-gradient(135deg, #7c3aed, #6d28d9)", boxShadow: "0 0 20px rgba(124,58,237,0.3)" }}
            >
              {loading ? "Signing in…" : "Sign in"}
              {!loading && <ChevronRight className="w-4 h-4 ml-1 inline" />}
            </Button>
          </form>

          <p className="mt-4 sm:mt-6 text-center text-sm" style={{ color: "var(--text-subtle)" }}>
            Don&apos;t have an account?{" "}
            <Link href="/signup" className="font-medium transition-colors hover:opacity-80" style={{ color: "#a78bfa" }}>
              Create account
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
