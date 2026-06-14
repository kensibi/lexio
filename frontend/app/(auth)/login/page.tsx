"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase";
import { LexioLogo } from "@/components/layout/LexioLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GitBranch } from "lucide-react";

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
    <div className="auth-bg flex flex-col items-center justify-center min-h-screen p-4">
      <div className="mb-8 flex flex-col items-center gap-3">
        <div className="w-12 h-12 rounded-xl flex items-center justify-center" style={{ background: "rgba(59,130,246,0.2)" }}>
          <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 3H5a2 2 0 0 0-2 2v4m6-6h10a2 2 0 0 1 2 2v4M9 3v18m0 0h10a2 2 0 0 0 2-2v-4M9 21H5a2 2 0 0 1-2-2v-4m0 0h18"/>
          </svg>
        </div>
        <LexioLogo size="lg" />
      </div>

      <div className="w-full max-w-[400px] bg-[#1e1e1e] rounded-xl border border-[#2d2d2d] p-8 animate-fade-in">
        <h1 className="text-[15px] font-semibold text-[#ededed] mb-1">Sign in to Lexio</h1>
        <p className="text-[12px] text-[#71717a] mb-6">Welcome back. Sign in to your account.</p>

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
            <div className="w-full border-t border-[#2f2f2f]" />
          </div>
          <div className="relative flex justify-center">
            <span className="bg-[#242424] px-3 text-[11px] text-[#9ca3af] uppercase tracking-wide">or</span>
          </div>
        </div>

        <form onSubmit={handleEmail} className="space-y-4">
          <div>
            <Label className="text-[12px] font-medium text-[#d4d4d8] mb-1.5 block">Email address</Label>
            <Input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="you@company.com"
              required
              className="h-9 text-[13px] border-[#2f2f2f] focus:border-[#3b82f6] focus:ring-[#3b82f6] bg-[#242424] text-[#e0e0e0] rounded-[6px]"
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <Label className="text-[12px] font-medium text-[#d4d4d8]">Password</Label>
              <Link href="/reset-password" className="text-[11px] text-[#3b82f6] hover:underline">
                Forgot password?
              </Link>
            </div>
            <Input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              className="h-9 text-[13px] border-[#2f2f2f] focus:border-[#3b82f6] focus:ring-[#3b82f6] bg-[#242424] text-[#e0e0e0] rounded-[6px]"
            />
          </div>
          <Button
            type="submit"
            disabled={loading}
            className="w-full h-9 text-[13px] bg-[#3b82f6] hover:bg-[#2563eb] text-white rounded-[6px]"
          >
            {loading ? "Signing in…" : "Sign in"}
          </Button>
        </form>

        <p className="mt-5 text-center text-[12px] text-[#71717a]">
          Don&apos;t have an account?{" "}
          <Link href="/signup" className="text-[#3b82f6] hover:underline">
            Create an account
          </Link>
        </p>
      </div>
      <p className="mt-8 text-center text-[11px]" style={{ color: "#383838" }}>
        © 2026 Lexio Inc. · <a href="#" className="hover:underline">Privacy</a> · <a href="#" className="hover:underline">Terms</a>
      </p>
    </div>
  );
}
