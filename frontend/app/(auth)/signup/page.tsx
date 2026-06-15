"use client";

import { useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase";
import { LexioLogo } from "@/components/layout/LexioLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GitBranch, Zap, Shield, GitCompare, ChevronRight, Mail } from "lucide-react";

const leftFeatures = [
  { icon: GitCompare, text: "Compare any LLM side-by-side" },
  { icon: Zap, text: "LLM-as-judge quality scoring" },
  { icon: Shield, text: "Regression gates for CI/CD" },
];

export default function SignupPage() {
  const supabase = createClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [githubLoading, setGithubLoading] = useState(false);
  const [done, setDone] = useState(false);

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
    if (password !== confirm) { setError("Passwords do not match."); return; }
    setLoading(true);
    setError(null);
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: `${location.origin}/app/dashboard` },
    });
    if (error) {
      setError(error.message);
      setLoading(false);
    } else {
      setDone(true);
    }
  }

  if (done) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6" style={{ background: "#08090f" }}>
        <div className="orb orb-1 fixed" />
        <div className="w-full max-w-[400px] text-center p-8 rounded-2xl relative z-10" style={{ background: "rgba(14,15,26,0.9)", border: "1px solid rgba(255,255,255,0.06)", backdropFilter: "blur(20px)" }}>
          <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-5" style={{ background: "rgba(139,92,246,0.1)", border: "1px solid rgba(139,92,246,0.2)" }}>
            <Mail className="w-6 h-6" style={{ color: "#a78bfa" }} />
          </div>
          <h2 className="text-xl font-bold text-white mb-2">Check your email</h2>
          <p className="text-sm mb-5" style={{ color: "#7878a0" }}>
            We sent a confirmation link to <span className="text-white">{email}</span>. Click it to activate your account.
          </p>
          <Link href="/login" className="text-sm font-medium transition-colors hover:text-white" style={{ color: "#a78bfa" }}>
            ← Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex" style={{ background: "#08090f" }}>
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div className="orb orb-1" />
        <div className="orb orb-2" />
      </div>

      {/* Left panel */}
      <div className="hidden lg:flex flex-col justify-between w-[480px] flex-shrink-0 p-10 relative z-10 border-r" style={{ background: "rgba(5,6,12,0.8)", borderColor: "rgba(255,255,255,0.05)" }}>
        <div>
          <LexioLogo size="md" />
          <div className="mt-16">
            <h2 className="text-3xl font-bold text-white leading-tight mb-4">
              Start shipping better<br />
              <span className="gradient-text">AI in minutes</span>
            </h2>
            <p className="text-sm leading-relaxed mb-10" style={{ color: "#7878a0" }}>
              Free to get started. No credit card required. Connect to your LLM providers and run your first comparison in under 5 minutes.
            </p>
            <div className="space-y-4">
              {leftFeatures.map(f => {
                const Icon = f.icon;
                return (
                  <div key={f.text} className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: "rgba(139,92,246,0.1)", border: "1px solid rgba(139,92,246,0.2)" }}>
                      <Icon className="w-4 h-4" style={{ color: "#a78bfa" }} />
                    </div>
                    <span className="text-sm" style={{ color: "#9090b8" }}>{f.text}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <div className="p-4 rounded-xl" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.05)" }}>
          <p className="text-xs" style={{ color: "#404060" }}>Free plan includes 500K tokens/month, 5 comparisons/day, and full SDK access.</p>
        </div>
      </div>

      {/* Right panel - form */}
      <div className="flex-1 flex flex-col items-center justify-center p-6 relative z-10">
        <div className="lg:hidden mb-8">
          <LexioLogo size="md" />
        </div>

        <div className="w-full max-w-[400px]">
          <div className="mb-8">
            <h1 className="text-2xl font-bold text-white mb-2">Create your account</h1>
            <p className="text-sm" style={{ color: "#7878a0" }}>Start managing prompts in minutes. Free forever.</p>
          </div>

          {error && (
            <div className="mb-5 px-4 py-3 rounded-xl text-sm" style={{ background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", color: "#fca5a5" }}>
              {error}
            </div>
          )}

          <Button
            onClick={handleGitHub}
            disabled={githubLoading}
            className="w-full mb-5 h-11 text-sm font-medium text-white rounded-xl flex items-center justify-center gap-2.5 transition-all hover:opacity-90"
            style={{ background: "#161b22", border: "1px solid rgba(255,255,255,0.1)" }}
          >
            <GitBranch className="w-4 h-4" />
            {githubLoading ? "Redirecting…" : "Continue with GitHub"}
          </Button>

          <div className="relative my-5">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t" style={{ borderColor: "rgba(255,255,255,0.06)" }} />
            </div>
            <div className="relative flex justify-center">
              <span className="px-3 text-[11px] uppercase tracking-widest" style={{ background: "#08090f", color: "#3a3a5a" }}>or continue with email</span>
            </div>
          </div>

          <form onSubmit={handleEmail} className="space-y-4">
            <div>
              <Label className="text-xs font-medium mb-1.5 block" style={{ color: "#8080a0" }}>Email address</Label>
              <Input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com" required
                className="h-11 text-sm rounded-xl" style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.08)", color: "#e0e0ff" }} />
            </div>
            <div>
              <Label className="text-xs font-medium mb-1.5 block" style={{ color: "#8080a0" }}>Password</Label>
              <Input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Min 8 characters" required minLength={8}
                className="h-11 text-sm rounded-xl" style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.08)", color: "#e0e0ff" }} />
            </div>
            <div>
              <Label className="text-xs font-medium mb-1.5 block" style={{ color: "#8080a0" }}>Confirm password</Label>
              <Input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="••••••••" required
                className="h-11 text-sm rounded-xl" style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.08)", color: "#e0e0ff" }} />
            </div>
            <Button type="submit" disabled={loading}
              className="w-full h-11 text-sm font-bold text-white rounded-xl transition-all hover:opacity-90"
              style={{ background: "linear-gradient(135deg, #7c3aed, #6d28d9)", boxShadow: "0 0 20px rgba(124,58,237,0.3)" }}>
              {loading ? "Creating account…" : "Create account"}
              {!loading && <ChevronRight className="w-4 h-4 ml-1 inline" />}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm" style={{ color: "#5a5a7a" }}>
            Already have an account?{" "}
            <Link href="/login" className="font-medium transition-colors hover:text-white" style={{ color: "#a78bfa" }}>Sign in</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
