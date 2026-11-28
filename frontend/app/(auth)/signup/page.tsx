"use client";

import { useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase";
import { LexioLogo } from "@/components/layout/LexioLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Zap, GitCompare, ChevronRight, Mail } from "lucide-react";

const leftFeatures = [
  { icon: GitCompare, text: "Compare any LLM side-by-side" },
  { icon: Zap, text: "LLM-as-judge quality scoring" },
];

export default function SignupPage() {
  const supabase = createClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [githubLoading, setGithubLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [done, setDone] = useState(false);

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
          <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-5" style={{ background: "rgba(0,212,168,0.1)", border: "1px solid rgba(0,212,168,0.2)" }}>
            <Mail className="w-6 h-6" style={{ color: "#00d4a8" }} />
          </div>
          <h2 className="text-xl font-bold text-white mb-2">Check your email</h2>
          <p className="text-sm mb-5" style={{ color: "#7878a0" }}>
            We sent a confirmation link to <span className="text-white">{email}</span>. Click it to activate your account.
          </p>
          <Link href="/login" className="text-sm font-medium transition-colors hover:text-white" style={{ color: "#00d4a8" }}>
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
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: "rgba(0,212,168,0.1)", border: "1px solid rgba(0,212,168,0.2)" }}>
                      <Icon className="w-4 h-4" style={{ color: "#00d4a8" }} />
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
            disabled={githubLoading || googleLoading}
            className="w-full h-11 text-sm font-medium text-white rounded-xl flex items-center justify-center gap-2.5 transition-all hover:opacity-90"
            style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)" }}
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
            </svg>
            {githubLoading ? "Redirecting…" : "Continue with GitHub"}
          </Button>

          <Button
            onClick={handleGoogle}
            disabled={githubLoading || googleLoading}
            className="w-full mt-3 h-11 text-sm font-medium text-white rounded-xl flex items-center justify-center gap-2.5 transition-all hover:opacity-90"
            style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)" }}
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
            </svg>
            {googleLoading ? "Redirecting…" : "Continue with Google"}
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
              style={{ background: "linear-gradient(135deg, #00d4a8, #00b4d8)", boxShadow: "0 0 20px rgba(0,212,168,0.3)" }}>
              {loading ? "Creating account…" : "Create account"}
              {!loading && <ChevronRight className="w-4 h-4 ml-1 inline" />}
            </Button>
          </form>

          <p className="mt-4 text-center text-xs" style={{ color: "#5a5a7a" }}>
            By continuing you agree to the{" "}
            <Link href="/terms" className="underline hover:opacity-80">Terms</Link> and{" "}
            <Link href="/privacy" className="underline hover:opacity-80">Privacy Policy</Link>.
          </p>

          <p className="mt-6 text-center text-sm" style={{ color: "#5a5a7a" }}>
            Already have an account?{" "}
            <Link href="/login" className="font-medium transition-colors hover:text-white" style={{ color: "#00d4a8" }}>Sign in</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
