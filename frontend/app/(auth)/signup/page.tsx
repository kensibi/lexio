"use client";

import { useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase";
import { LexioLogo } from "@/components/layout/LexioLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GitBranch } from "lucide-react";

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
      <div className="auth-bg flex flex-col items-center justify-center min-h-screen p-4">
        <div className="mb-8"><LexioLogo size="lg" /></div>
        <div className="w-full max-w-[400px] bg-white rounded-lg border border-[#e5e7eb] shadow-sm p-8 text-center animate-fade-in">
          <div className="w-12 h-12 rounded-full bg-[#3ecf8e]/10 flex items-center justify-center mx-auto mb-4">
            <svg className="w-6 h-6 text-[#3ecf8e]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
          </div>
          <h2 className="text-[15px] font-semibold text-[#0f172a] mb-2">Check your email</h2>
          <p className="text-[12px] text-[#6b7280]">
            We sent a confirmation link to <strong>{email}</strong>. Click it to activate your account.
          </p>
          <Link href="/login" className="block mt-5 text-[12px] text-[#3ecf8e] hover:underline">
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-bg flex flex-col items-center justify-center min-h-screen p-4">
      <div className="mb-8"><LexioLogo size="lg" /></div>

      <div className="w-full max-w-[400px] bg-white rounded-lg border border-[#e5e7eb] shadow-sm p-8 animate-fade-in">
        <h1 className="text-[15px] font-semibold text-[#0f172a] mb-1">Create your account</h1>
        <p className="text-[12px] text-[#6b7280] mb-6">Start managing prompts in minutes.</p>

        {error && (
          <div className="mb-4 px-3 py-2 rounded bg-red-50 border border-red-200 text-[12px] text-[#cc4b4b]">
            {error}
          </div>
        )}

        <Button
          onClick={handleGitHub}
          disabled={githubLoading}
          className="w-full mb-4 bg-[#24292f] hover:bg-[#1c2128] text-white text-[13px] h-9 rounded-[6px]"
        >
          <GitBranch className="w-4 h-4 mr-2" />
          {githubLoading ? "Redirecting…" : "Continue with GitHub"}
        </Button>

        <div className="relative my-5">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-[#e5e7eb]" />
          </div>
          <div className="relative flex justify-center">
            <span className="bg-white px-3 text-[11px] text-[#9ca3af] uppercase tracking-wide">or</span>
          </div>
        </div>

        <form onSubmit={handleEmail} className="space-y-4">
          <div>
            <Label className="text-[12px] font-medium text-[#374151] mb-1.5 block">Email address</Label>
            <Input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com" required className="h-9 text-[13px] border-[#d1d5db] focus:border-[#3ecf8e] rounded-[6px]" />
          </div>
          <div>
            <Label className="text-[12px] font-medium text-[#374151] mb-1.5 block">Password</Label>
            <Input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Min 8 characters" required minLength={8} className="h-9 text-[13px] border-[#d1d5db] focus:border-[#3ecf8e] rounded-[6px]" />
          </div>
          <div>
            <Label className="text-[12px] font-medium text-[#374151] mb-1.5 block">Confirm password</Label>
            <Input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="••••••••" required className="h-9 text-[13px] border-[#d1d5db] focus:border-[#3ecf8e] rounded-[6px]" />
          </div>
          <Button type="submit" disabled={loading} className="w-full h-9 text-[13px] bg-[#3ecf8e] hover:bg-[#2db97d] text-white rounded-[6px]">
            {loading ? "Creating account…" : "Create account"}
          </Button>
        </form>

        <p className="mt-5 text-center text-[12px] text-[#6b7280]">
          Already have an account?{" "}
          <Link href="/login" className="text-[#3ecf8e] hover:underline">Sign in</Link>
        </p>
      </div>
    </div>
  );
}
