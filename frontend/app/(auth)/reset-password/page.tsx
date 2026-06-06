"use client";

import { useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase";
import { LexioLogo } from "@/components/layout/LexioLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function ResetPasswordPage() {
  const supabase = createClient();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${location.origin}/reset-password/confirm`,
    });
    if (error) { setError(error.message); setLoading(false); }
    else setDone(true);
  }

  if (done) {
    return (
      <div className="auth-bg flex flex-col items-center justify-center min-h-screen p-4">
        <div className="mb-8"><LexioLogo size="lg" /></div>
        <div className="w-full max-w-[400px] bg-white rounded-lg border border-[#e5e7eb] p-8 text-center animate-fade-in">
          <h2 className="text-[15px] font-semibold mb-2">Check your email</h2>
          <p className="text-[12px] text-[#6b7280]">A password reset link was sent to <strong>{email}</strong>.</p>
          <Link href="/login" className="block mt-5 text-[12px] text-[#3ecf8e] hover:underline">Back to sign in</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-bg flex flex-col items-center justify-center min-h-screen p-4">
      <div className="mb-8"><LexioLogo size="lg" /></div>
      <div className="w-full max-w-[400px] bg-white rounded-lg border border-[#e5e7eb] p-8 animate-fade-in">
        <h1 className="text-[15px] font-semibold mb-1">Reset your password</h1>
        <p className="text-[12px] text-[#6b7280] mb-6">Enter your email and we&apos;ll send a reset link.</p>
        {error && <div className="mb-4 px-3 py-2 rounded bg-red-50 border border-red-200 text-[12px] text-[#cc4b4b]">{error}</div>}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label className="text-[12px] font-medium text-[#374151] mb-1.5 block">Email address</Label>
            <Input type="email" value={email} onChange={e => setEmail(e.target.value)} required placeholder="you@company.com" className="h-9 text-[13px] border-[#d1d5db] focus:border-[#3ecf8e] rounded-[6px]" />
          </div>
          <Button type="submit" disabled={loading} className="w-full h-9 text-[13px] bg-[#3ecf8e] hover:bg-[#2db97d] text-white rounded-[6px]">
            {loading ? "Sending…" : "Send reset link"}
          </Button>
        </form>
        <p className="mt-5 text-center text-[12px] text-[#6b7280]">
          <Link href="/login" className="text-[#3ecf8e] hover:underline">Back to sign in</Link>
        </p>
      </div>
    </div>
  );
}
