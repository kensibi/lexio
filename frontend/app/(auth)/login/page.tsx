"use client";

import { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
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
  GitCompare,
  Rocket,
  Shield,
  Zap,
} from "lucide-react";

const leftFeatures = [
  { icon: Shield, text: "Prompts encrypted in Supabase Vault (AES-256)" },
  { icon: GitCompare, text: "Compare any LLM side-by-side" },
  { icon: Zap, text: "LLM-as-judge quality scoring" },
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
                <span className="rounded-md border px-2 py-1 text-[10px] font-bold uppercase text-primary" style={{ borderColor: "rgba(0,212,168,0.22)", background: "rgba(0,212,168,0.08)" }}>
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
          <span className="text-[12px] font-semibold text-foreground">Workflow complete</span>
        </div>
        <Rocket className="h-4 w-4 text-emerald-400" />
      </div>
    </div>
  );
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [githubLoading, setGithubLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  useEffect(() => {
    const urlError = searchParams.get("error");
    if (urlError === "auth_callback_failed") {
      setError("Authentication failed. Please try again.");
    }
  }, [searchParams]);

  async function handleGitHub() {
    setGithubLoading(true);
    setError(null);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "github",
      options: { redirectTo: `${location.origin}/callback` },
    });
    if (error) { setError(error.message); setGithubLoading(false); }
  }

  async function handleGoogle() {
    setGoogleLoading(true);
    setError(null);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${location.origin}/callback` },
    });
    if (error) { setError(error.message); setGoogleLoading(false); }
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
      router.push("/app/prompts");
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
                    <div className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: "rgba(0,212,168,0.1)", border: "1px solid rgba(0,212,168,0.2)" }}>
                      <Icon className="w-3.5 h-3.5" style={{ color: "#00d4a8" }} />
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
            disabled={githubLoading || googleLoading}
            className="w-full h-11 text-sm font-medium rounded-xl flex items-center justify-center gap-2.5 transition-all hover:opacity-90"
            style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", color: "#e8f0ff" }}
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
            </svg>
            {githubLoading ? "Redirecting…" : "Continue with GitHub"}
          </Button>

          <Button
            onClick={handleGoogle}
            disabled={githubLoading || googleLoading}
            className="w-full mt-3 h-11 text-sm font-medium rounded-xl flex items-center justify-center gap-2.5 transition-all hover:opacity-90"
            style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", color: "#e8f0ff" }}
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
            </svg>
            {googleLoading ? "Redirecting…" : "Continue with Google"}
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
              style={{ background: "linear-gradient(135deg, #00d4a8, #00b4d8)", boxShadow: "0 0 20px rgba(0,212,168,0.3)" }}
            >
              {loading ? "Signing in…" : "Sign in"}
              {!loading && <ChevronRight className="w-4 h-4 ml-1 inline" />}
            </Button>
          </form>

          <p className="mt-4 text-center text-xs" style={{ color: "var(--text-subtle)" }}>
            By continuing you agree to the{" "}
            <Link href="/terms" className="underline hover:opacity-80">Terms</Link> and{" "}
            <Link href="/privacy" className="underline hover:opacity-80">Privacy Policy</Link>.
          </p>

          <p className="mt-4 sm:mt-6 text-center text-sm" style={{ color: "var(--text-subtle)" }}>
            Don&apos;t have an account?{" "}
            <Link href="/signup" className="font-medium transition-colors hover:opacity-80" style={{ color: "#00d4a8" }}>
              Create account
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
