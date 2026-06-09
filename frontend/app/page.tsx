import Link from "next/link";
import { LexioLogo } from "@/components/layout/LexioLogo";

export default function Home() {
  return (
    <div className="flex min-h-screen">
      {/* ── Left panel ── */}
      <div
        className="hidden lg:flex lg:w-[55%] flex-col relative overflow-hidden"
        style={{ background: "#0a0a0a" }}
      >
        {/* Subtle grid texture */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            backgroundImage:
              "linear-gradient(rgba(62,207,142,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(62,207,142,0.04) 1px, transparent 1px)",
            backgroundSize: "40px 40px",
          }}
        />

        {/* Radial glow */}
        <div
          className="absolute pointer-events-none"
          style={{
            width: 600,
            height: 600,
            borderRadius: "50%",
            background:
              "radial-gradient(circle, rgba(62,207,142,0.12) 0%, transparent 70%)",
            top: "30%",
            left: "20%",
            transform: "translate(-50%, -50%)",
          }}
        />

        {/* Logo */}
        <div className="relative z-10 p-10">
          <LexioLogo size="lg" />
        </div>

        {/* Hero copy */}
        <div className="relative z-10 flex-1 flex flex-col justify-center px-14 pb-10">
          <p
            className="text-xs font-semibold tracking-[0.2em] uppercase mb-4"
            style={{ color: "#3ecf8e" }}
          >
            LLM Evaluation Platform
          </p>
          <h1
            className="text-[2.75rem] font-bold leading-[1.15] tracking-tight mb-6"
            style={{ color: "#f0fdf4", fontFamily: "var(--font-sans)" }}
          >
            Test every prompt.
            <br />
            <span style={{ color: "#3ecf8e" }}>Ship with confidence.</span>
          </h1>
          <p className="text-base leading-7 max-w-sm" style={{ color: "#71717a" }}>
            Run structured evaluations across models, compare outputs side-by-side,
            and catch regressions before they reach production.
          </p>

          {/* Feature pills */}
          <div className="flex flex-wrap gap-2 mt-8">
            {["Prompt versioning", "A/B model testing", "LLM-as-judge", "Usage analytics"].map(
              (f) => (
                <span
                  key={f}
                  className="text-xs px-3 py-1.5 rounded-full border"
                  style={{
                    color: "#a1a1aa",
                    borderColor: "rgba(255,255,255,0.08)",
                    background: "rgba(255,255,255,0.03)",
                  }}
                >
                  {f}
                </span>
              )
            )}
          </div>
        </div>

        {/* Illustration: evaluation grid */}
        <div className="relative z-10 px-14 pb-14">
          <EvalIllustration />
        </div>
      </div>

      {/* ── Right panel ── */}
      <div
        className="flex-1 flex flex-col items-center justify-center px-6 py-12"
        style={{ background: "#ffffff" }}
      >
        {/* Mobile-only logo */}
        <div
          className="lg:hidden mb-10 px-4 py-2 rounded-xl"
          style={{ background: "#0a0a0a" }}
        >
          <LexioLogo size="lg" />
        </div>

        <div className="w-full max-w-[380px]">
          <h2
            className="text-2xl font-bold tracking-tight mb-1"
            style={{ color: "#0f172a" }}
          >
            Get started
          </h2>
          <p className="text-sm mb-8" style={{ color: "#6b7280" }}>
            Start evaluating your prompts in minutes.
          </p>

          {/* Primary CTA */}
          <Link
            href="/signup"
            className="flex items-center justify-center w-full h-10 rounded-md text-sm font-semibold text-white transition-opacity hover:opacity-90"
            style={{ background: "#3ecf8e" }}
          >
            Create a free account
          </Link>

          <div className="relative my-5">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t" style={{ borderColor: "#e5e7eb" }} />
            </div>
            <div className="relative flex justify-center">
              <span
                className="bg-white px-3 text-[11px] uppercase tracking-wider"
                style={{ color: "#9ca3af" }}
              >
                or
              </span>
            </div>
          </div>

          {/* Secondary CTA */}
          <Link
            href="/login"
            className="flex items-center justify-center w-full h-10 rounded-md text-sm font-medium border transition-colors hover:bg-gray-50"
            style={{ color: "#0f172a", borderColor: "#d1d5db" }}
          >
            Sign in to existing account
          </Link>

          {/* Social proof */}
          <div
            className="mt-10 pt-8 border-t"
            style={{ borderColor: "#f1f5f9" }}
          >
            <div className="flex items-start gap-3">
              <div
                className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-xs font-bold text-white mt-0.5"
                style={{ background: "#3ecf8e" }}
              >
                L
              </div>
              <div>
                <p className="text-sm leading-relaxed" style={{ color: "#374151" }}>
                  &ldquo;Lexio cut our prompt iteration cycle from days to hours.
                  The side-by-side model comparison alone is worth it.&rdquo;
                </p>
                <p className="text-xs mt-1.5" style={{ color: "#9ca3af" }}>
                  Engineering Lead, AI-first startup
                </p>
              </div>
            </div>
          </div>

          <p className="text-center text-xs mt-8" style={{ color: "#9ca3af" }}>
            By continuing, you agree to Lexio&apos;s{" "}
            <span className="underline cursor-pointer" style={{ color: "#6b7280" }}>
              Terms of Service
            </span>{" "}
            and{" "}
            <span className="underline cursor-pointer" style={{ color: "#6b7280" }}>
              Privacy Policy
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}

function EvalIllustration() {
  const models = ["GPT-4o", "Claude 3.5", "Gemini 1.5"];
  const scores = [92, 87, 78];
  const colors = ["#3ecf8e", "#60a5fa", "#f59e0b"];

  return (
    <div
      className="rounded-xl border p-5"
      style={{
        borderColor: "rgba(255,255,255,0.07)",
        background: "rgba(255,255,255,0.02)",
      }}
    >
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div>
          <p className="text-xs font-medium" style={{ color: "#d4d4d8" }}>
            Evaluation run
          </p>
          <p className="text-[11px] mt-0.5" style={{ color: "#52525b" }}>
            customer-support-v3 · 24 test cases
          </p>
        </div>
        <span
          className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
          style={{ background: "rgba(62,207,142,0.15)", color: "#3ecf8e" }}
        >
          Completed
        </span>
      </div>

      {/* Model scores */}
      <div className="space-y-3">
        {models.map((model, i) => (
          <div key={model}>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px]" style={{ color: "#a1a1aa" }}>
                {model}
              </span>
              <span className="text-[11px] font-semibold" style={{ color: colors[i] }}>
                {scores[i]}%
              </span>
            </div>
            <div
              className="h-1.5 rounded-full overflow-hidden"
              style={{ background: "rgba(255,255,255,0.05)" }}
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${scores[i]}%`,
                  background: colors[i],
                  opacity: 0.85,
                }}
              />
            </div>
          </div>
        ))}
      </div>

      {/* Sample output snippet */}
      <div
        className="mt-4 rounded-lg p-3"
        style={{ background: "rgba(0,0,0,0.3)", border: "1px solid rgba(255,255,255,0.05)" }}
      >
        <div className="flex items-center gap-1.5 mb-2">
          <div className="w-1.5 h-1.5 rounded-full" style={{ background: "#3ecf8e" }} />
          <span className="text-[10px] font-medium" style={{ color: "#52525b" }}>
            GPT-4o · test_case_07
          </span>
        </div>
        <p className="text-[11px] leading-5" style={{ color: "#71717a" }}>
          <span style={{ color: "#a1a1aa" }}>&ldquo;</span>
          I understand your frustration. Let me pull up your order details
          and resolve this right away…
          <span style={{ color: "#a1a1aa" }}>&rdquo;</span>
        </p>
      </div>
    </div>
  );
}
