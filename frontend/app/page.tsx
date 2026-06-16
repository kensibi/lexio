import Link from "next/link";
import { LexioLogo } from "@/components/layout/LexioLogo";

const features = [
  {
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
      </svg>
    ),
    title: "Vault-Encrypted Prompts",
    description: "Your prompt IP is encrypted at rest using Supabase Vault — AES-256 keys you own. No plaintext in the database, ever.",
    color: "#f472b6",
    highlight: true,
  },
  {
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" />
      </svg>
    ),
    title: "Multi-model Compare",
    description: "A/B test any combination of LLMs side-by-side in a single API call. See outputs, latency, and cost at a glance.",
    color: "#a78bfa",
  },
  {
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 3.104v5.714a2.25 2.25 0 01-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 014.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15.3M14.25 3.104c.251.023.501.05.75.082M19.8 15.3l-1.57.393A9.065 9.065 0 0112 15a9.065 9.065 0 00-6.23-.693L5 14.5m14.8.8l1.402 1.402c1.232 1.232.65 3.318-1.067 3.611A48.309 48.309 0 0112 21c-2.773 0-5.491-.235-8.135-.687-1.718-.293-2.3-2.379-1.067-3.61L5 14.5" />
      </svg>
    ),
    title: "LLM-as-Judge Scoring",
    description: "AI-powered quality evaluation with composite scores. Automatically rank models by output quality, not just speed.",
    color: "#22d3ee",
  },
  {
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25zM6.75 12h.008v.008H6.75V12zm0 3h.008v.008H6.75V15zm0 3h.008v.008H6.75V18z" />
      </svg>
    ),
    title: "Prompt Versioning",
    description: "Immutable version history with stable/draft promotion. Roll back instantly. Never lose a working prompt.",
    color: "#fb923c",
  },
  {
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
    title: "Regression Gates",
    description: "Block CI/CD deploys when prompt quality drops below your threshold. Catch regressions before production.",
    color: "#34d399",
  },
];

const stats = [
  { value: "10+", label: "LLM providers" },
  { value: "<1s", label: "avg latency" },
  { value: "100%", label: "API coverage" },
];

export default function Home() {
  return (
    <div className="min-h-screen text-[#eeeeff] overflow-hidden" style={{ background: "#08090f" }}>
      {/* Animated background orbs */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div className="orb orb-1" />
        <div className="orb orb-2" />
        <div className="orb orb-3" />
      </div>
      {/* Grid pattern */}
      <div className="fixed inset-0 grid-bg opacity-100 pointer-events-none z-0" />

      {/* Nav */}
      <nav className="relative z-10 flex items-center justify-between px-6 py-5 max-w-6xl mx-auto">
        <LexioLogo size="md" />
        <div className="flex items-center gap-3">
          <Link
            href="/login"
            className="text-sm font-medium transition-colors hover:text-white"
            style={{ color: "#7878a0" }}
          >
            Sign in
          </Link>
          <Link
            href="/signup"
            className="flex items-center gap-1.5 text-sm font-semibold text-white px-4 py-2 rounded-lg transition-all hover:opacity-90 hover:scale-[1.02] active:scale-[0.98]"
            style={{ background: "linear-gradient(135deg, #7c3aed, #6d28d9)", boxShadow: "0 0 20px rgba(124,58,237,0.3)" }}
          >
            Get started free
          </Link>
        </div>
      </nav>

      {/* Hero */}
      <main className="relative z-10 pt-16 pb-8 px-6">
        <div className="max-w-5xl mx-auto text-center">
          {/* Badge */}
          <div className="inline-flex items-center gap-2 mb-8 px-3 py-1.5 rounded-full border text-xs font-medium" style={{ borderColor: "rgba(139,92,246,0.25)", background: "rgba(139,92,246,0.06)", color: "#c4b5fd" }}>
            <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" />
            LLM Prompt Intelligence Platform
            <span style={{ color: "rgba(139,92,246,0.4)" }}>→</span>
          </div>

          {/* Headline */}
          <h1 className="text-5xl sm:text-6xl lg:text-7xl font-bold tracking-tight mb-6 leading-[1.05]">
            Ship AI features<br />
            <span className="gradient-text">with confidence</span>
          </h1>

          {/* Subtext */}
          <p className="text-lg leading-relaxed mb-10 max-w-2xl mx-auto" style={{ color: "#7878a0" }}>
            Your prompts are valuable IP. Lexio stores them encrypted in Vault, versions every change immutably,
            and lets you compare outputs across every major LLM — with zero plaintext exposure.
          </p>

          {/* CTAs */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mb-16">
            <Link
              href="/signup"
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-sm font-bold text-white transition-all hover:opacity-90 hover:scale-[1.02] active:scale-[0.98]"
              style={{ background: "linear-gradient(135deg, #7c3aed, #6d28d9)", boxShadow: "0 0 30px rgba(124,58,237,0.35), 0 4px 16px rgba(0,0,0,0.4)" }}
            >
              Start for free →
            </Link>
            <Link
              href="/login"
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-sm font-medium transition-all hover:border-white/20 hover:bg-white/5"
              style={{ border: "1px solid rgba(255,255,255,0.08)", color: "#a0a0c0" }}
            >
              Sign in
            </Link>
          </div>

          {/* Stats */}
          <div className="flex items-center justify-center gap-8 mb-8">
            {stats.map((s) => (
              <div key={s.label} className="text-center">
                <div className="text-2xl font-bold text-white">{s.value}</div>
                <div className="text-xs mt-0.5" style={{ color: "#5a5a7a" }}>{s.label}</div>
              </div>
            ))}
          </div>

          {/* Security trust bar */}
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 mb-16">
            {[
              { icon: "🔒", label: "AES-256 Vault encryption" },
              { icon: "🗂️", label: "Immutable prompt history" },
              { icon: "🔑", label: "BYOK provider keys" },
              { icon: "🛡️", label: "RLS-scoped access" },
            ].map(item => (
              <div key={item.label} className="flex items-center gap-1.5 text-xs" style={{ color: "#5a5a7a" }}>
                <span>{item.icon}</span>
                <span>{item.label}</span>
              </div>
            ))}
          </div>

          {/* Product preview card */}
          <div className="relative max-w-3xl mx-auto">
            {/* Glow behind card */}
            <div className="absolute inset-0 rounded-2xl blur-3xl" style={{ background: "radial-gradient(ellipse, rgba(139,92,246,0.15), transparent 70%)" }} />
            <div className="relative rounded-2xl overflow-hidden border" style={{ background: "rgba(14,15,26,0.9)", borderColor: "rgba(255,255,255,0.08)", backdropFilter: "blur(20px)" }}>
              {/* Window chrome */}
              <div className="flex items-center gap-3 px-5 py-3 border-b" style={{ borderColor: "rgba(255,255,255,0.05)", background: "rgba(255,255,255,0.02)" }}>
                <div className="flex gap-1.5">
                  <div className="w-2.5 h-2.5 rounded-full" style={{ background: "rgba(248,113,113,0.5)" }} />
                  <div className="w-2.5 h-2.5 rounded-full" style={{ background: "rgba(251,191,36,0.5)" }} />
                  <div className="w-2.5 h-2.5 rounded-full" style={{ background: "rgba(52,211,153,0.5)" }} />
                </div>
                <span className="text-xs font-mono" style={{ color: "rgba(255,255,255,0.2)" }}>lexio · analysis matrix</span>
                <div className="ml-auto flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: "#34d399" }} />
                  <span className="text-[10px] font-mono" style={{ color: "rgba(52,211,153,0.7)" }}>live</span>
                </div>
              </div>

              {/* Mock content */}
              <div className="p-6 text-left">
                {/* Prompt */}
                <div className="mb-5 p-3 rounded-xl" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.05)" }}>
                  <p className="text-[10px] font-bold uppercase tracking-widest mb-1.5" style={{ color: "rgba(255,255,255,0.2)" }}>Prompt</p>
                  <p className="text-sm font-mono" style={{ color: "rgba(255,255,255,0.55)" }}>&quot;Analyze the customer feedback and identify the top 3 actionable improvements...&quot;</p>
                </div>

                {/* Results */}
                <p className="text-[10px] font-bold uppercase tracking-widest mb-3" style={{ color: "rgba(255,255,255,0.2)" }}>Analysis Matrix · 3 models</p>
                <div className="space-y-3">
                  {[
                    { name: "claude-sonnet-4", provider: "Anthropic", score: 94, latency: "0.8s", cost: "$0.002", color: "#a78bfa", bar: "94%", best: true },
                    { name: "gpt-4o", provider: "OpenAI", score: 91, latency: "1.2s", cost: "$0.003", color: "#60a5fa", bar: "91%", best: false },
                    { name: "gemini-1.5-pro", provider: "Google", score: 87, latency: "0.6s", cost: "$0.001", color: "#34d399", bar: "87%", best: false },
                  ].map(m => (
                    <div key={m.name} className="flex items-center gap-3">
                      <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: m.color }} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-medium" style={{ color: "rgba(255,255,255,0.65)" }}>{m.name}</span>
                          <div className="flex items-center gap-3 text-[10px] font-mono">
                            <span className="font-bold" style={{ color: m.color }}>{m.score}%</span>
                            <span style={{ color: "rgba(255,255,255,0.25)" }}>{m.latency}</span>
                            <span style={{ color: "rgba(255,255,255,0.25)" }}>{m.cost}</span>
                          </div>
                        </div>
                        <div className="h-1 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.05)" }}>
                          <div className="h-full rounded-full" style={{ width: m.bar, background: m.color, opacity: 0.6 }} />
                        </div>
                      </div>
                      {m.best && (
                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded uppercase tracking-tight flex-shrink-0" style={{ background: "rgba(167,139,250,0.12)", color: "#a78bfa", border: "1px solid rgba(167,139,250,0.2)" }}>
                          optimal
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                <div className="mt-5 pt-4 border-t flex items-center gap-2" style={{ borderColor: "rgba(255,255,255,0.05)" }}>
                  <span className="text-[10px]" style={{ color: "rgba(167,139,250,0.7)" }}>✓ Scored by LLM-as-judge</span>
                  <span className="text-[10px]" style={{ color: "rgba(255,255,255,0.15)" }}>·</span>
                  <span className="text-[10px]" style={{ color: "rgba(255,255,255,0.25)" }}>3 models · 2.6s total</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Features */}
      <section className="relative z-10 py-24 px-6">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-12">
            <p className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: "#5a5a7a" }}>Everything you need</p>
            <h2 className="text-3xl font-bold text-white">The complete prompt engineering toolkit</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {features.map(f => (
              <div
                key={f.title}
                className="feature-card p-6"
                style={f.highlight ? { borderColor: `${f.color}30`, background: `rgba(244,114,182,0.04)` } : undefined}
              >
                <div className="w-10 h-10 rounded-xl flex items-center justify-center mb-4" style={{ background: `${f.color}15`, color: f.color }}>
                  {f.icon}
                </div>
                {f.highlight && (
                  <span className="inline-block text-[9px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded mb-2" style={{ background: `${f.color}18`, color: f.color, border: `1px solid ${f.color}30` }}>
                    Security
                  </span>
                )}
                <h3 className="text-sm font-bold text-white mb-2">{f.title}</h3>
                <p className="text-xs leading-relaxed" style={{ color: "#5a5a7a" }}>{f.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA Banner */}
      <section className="relative z-10 pb-24 px-6">
        <div className="max-w-2xl mx-auto text-center">
          <div className="rounded-2xl p-8" style={{ background: "rgba(139,92,246,0.06)", border: "1px solid rgba(139,92,246,0.15)" }}>
            <h2 className="text-2xl font-bold text-white mb-3">Ready to ship better AI?</h2>
            <p className="text-sm mb-6" style={{ color: "#7878a0" }}>Join engineering teams building with confidence.</p>
            <Link
              href="/signup"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-bold text-white transition-all hover:opacity-90"
              style={{ background: "linear-gradient(135deg, #7c3aed, #6d28d9)", boxShadow: "0 0 30px rgba(124,58,237,0.3)" }}
            >
              Get started for free →
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="relative z-10 px-6 py-6 border-t" style={{ borderColor: "rgba(255,255,255,0.04)" }}>
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <LexioLogo size="sm" />
          <p className="text-xs" style={{ color: "#3a3a5a" }}>© 2026 Lexio · Built for LLM teams</p>
          <div className="flex gap-4">
            {["Privacy", "Terms"].map(t => (
              <span key={t} className="text-xs cursor-pointer transition-colors hover:text-white/50" style={{ color: "#3a3a5a" }}>{t}</span>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
}
