import Link from "next/link";
import { LexioLogo } from "@/components/layout/LexioLogo";

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      {/* ── Mobile header ── */}
      <div
        className="lg:hidden flex items-center justify-between px-6 py-4"
        style={{ background: "#0a0a0a" }}
      >
        <LexioLogo size="md" />
        <span
          className="text-xs tracking-widest uppercase font-medium"
          style={{ color: "#3ecf8e" }}
        >
          LLM Evaluation
        </span>
      </div>

      {/* ── Left dark panel ── */}
      <div
        className="hidden lg:flex lg:w-[56%] flex-col relative overflow-hidden"
        style={{ background: "#0a0a0a" }}
      >
        {/* Grid texture */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            backgroundImage:
              "linear-gradient(rgba(62,207,142,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(62,207,142,0.05) 1px, transparent 1px)",
            backgroundSize: "44px 44px",
          }}
        />

        {/* Glow centred on headline */}
        <div
          className="absolute pointer-events-none"
          style={{
            width: 700,
            height: 500,
            borderRadius: "50%",
            background:
              "radial-gradient(ellipse, rgba(62,207,142,0.18) 0%, transparent 68%)",
            top: "38%",
            left: "10%",
            transform: "translate(-10%, -50%)",
          }}
        />

        {/* Logo */}
        <div className="relative z-10 p-10 pb-0">
          <LexioLogo size="lg" />
        </div>

        {/* Hero copy */}
        <div className="relative z-10 flex-1 flex flex-col justify-center px-14 py-10">
          <p
            className="text-[11px] font-semibold tracking-[0.22em] uppercase mb-5"
            style={{ color: "#3ecf8e" }}
          >
            LLM Evaluation Platform
          </p>
          <h1
            className="text-[2.5rem] leading-[1.12] mb-6"
            style={{
              color: "#f0fdf4",
              fontFamily: "var(--font-display)",
              letterSpacing: "-0.03em",
            }}
          >
            Test every prompt.
            <br />
            <em style={{ color: "#3ecf8e", fontStyle: "italic" }}>
              Ship with confidence.
            </em>
          </h1>
          <p
            className="text-[0.9375rem] leading-[1.75] max-w-[20rem]"
            style={{ color: "#71717a" }}
          >
            Run structured evaluations across models, compare outputs
            side-by-side, and catch regressions before they reach production.
          </p>

          {/* Feature pills */}
          <div className="flex flex-wrap gap-2 mt-8">
            {["Prompt versioning", "A/B model testing", "LLM-as-judge", "Usage analytics"].map(
              (f) => (
                <span
                  key={f}
                  className="text-[11px] px-3 py-1.5 rounded-full border font-mono"
                  style={{
                    color: "#71717a",
                    borderColor: "rgba(255,255,255,0.09)",
                    background: "rgba(255,255,255,0.03)",
                    fontFamily: "var(--font-jetbrains)",
                  }}
                >
                  {f}
                </span>
              )
            )}
          </div>
        </div>

        {/* Product illustration */}
        <div className="relative z-10 px-10 pb-12">
          <DiffIllustration />
        </div>
      </div>

      {/* ── Right white panel ── */}
      <div
        className="flex-1 flex flex-col items-center justify-center px-6 py-14"
        style={{
          background:
            "radial-gradient(ellipse at 60% 15%, rgba(62,207,142,0.06) 0%, transparent 60%), #fafafa",
        }}
      >
        <div className="w-full max-w-[360px]">
          {/* Accent line + heading */}
          <div
            className="w-8 h-[3px] rounded-full mb-5"
            style={{ background: "#3ecf8e" }}
          />
          <h2
            className="text-[1.625rem] leading-tight mb-1.5"
            style={{
              color: "#0f172a",
              fontFamily: "var(--font-display)",
              letterSpacing: "-0.02em",
            }}
          >
            Welcome to Lexio
          </h2>
          <p className="text-sm mb-8" style={{ color: "#6b7280" }}>
            Start evaluating your prompts in minutes.
          </p>

          {/* Primary CTA */}
          <Link
            href="/signup"
            className="flex items-center justify-center gap-2 w-full h-11 rounded-md text-sm font-semibold text-white transition-opacity hover:opacity-90"
            style={{ background: "#3ecf8e" }}
          >
            Create a free account
            <span aria-hidden>→</span>
          </Link>

          <div className="relative my-5">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t" style={{ borderColor: "#e5e7eb" }} />
            </div>
            <div className="relative flex justify-center">
              <span
                className="bg-[#fafafa] px-3 text-[11px] uppercase tracking-wider"
                style={{ color: "#9ca3af" }}
              >
                or
              </span>
            </div>
          </div>

          {/* Secondary CTA */}
          <Link
            href="/login"
            className="flex items-center justify-center w-full h-11 rounded-md text-sm font-medium border transition-colors hover:bg-white"
            style={{ color: "#374151", borderColor: "#d1d5db", background: "transparent" }}
          >
            Sign in to existing account
          </Link>

          {/* Social proof — star rating */}
          <div
            className="mt-10 pt-8 border-t"
            style={{ borderColor: "#e5e7eb" }}
          >
            <div className="flex gap-0.5 mb-3">
              {[...Array(5)].map((_, i) => (
                <svg key={i} width="14" height="14" viewBox="0 0 14 14" fill="#3ecf8e">
                  <path d="M7 1l1.545 3.09L12 4.635l-2.5 2.41.59 3.41L7 8.77l-3.09 1.685.59-3.41L2 4.635l3.455-.545z" />
                </svg>
              ))}
              <span className="text-xs ml-2 font-medium" style={{ color: "#374151" }}>
                4.9 / 5
              </span>
            </div>
            <p className="text-sm leading-relaxed" style={{ color: "#374151" }}>
              &ldquo;Lexio cut our prompt iteration cycle from days to hours.
              The side-by-side model comparison alone is worth it.&rdquo;
            </p>
            <p className="text-xs mt-2" style={{ color: "#9ca3af" }}>
              — Engineering Lead, AI-first startup
            </p>
          </div>

          <p className="text-center text-[11px] mt-8" style={{ color: "#9ca3af" }}>
            By continuing you agree to our{" "}
            <span className="underline cursor-pointer hover:text-gray-600 transition-colors">
              Terms
            </span>{" "}
            and{" "}
            <span className="underline cursor-pointer hover:text-gray-600 transition-colors">
              Privacy Policy
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}

function DiffIllustration() {
  return (
    <div
      className="rounded-xl border overflow-hidden"
      style={{
        borderColor: "rgba(255,255,255,0.08)",
        background: "rgba(255,255,255,0.02)",
      }}
    >
      {/* Toolbar */}
      <div
        className="flex items-center justify-between px-4 py-2.5 border-b"
        style={{ borderColor: "rgba(255,255,255,0.06)", background: "rgba(0,0,0,0.2)" }}
      >
        <div className="flex items-center gap-2">
          <span
            className="text-[11px] font-mono px-2 py-0.5 rounded"
            style={{
              background: "rgba(62,207,142,0.12)",
              color: "#3ecf8e",
              fontFamily: "var(--font-jetbrains)",
            }}
          >
            customer-support-v3
          </span>
          <span className="text-[10px]" style={{ color: "#52525b" }}>
            · 24 test cases
          </span>
        </div>
        <span
          className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
          style={{ background: "rgba(62,207,142,0.15)", color: "#3ecf8e" }}
        >
          ✓ Completed
        </span>
      </div>

      {/* Prompt */}
      <div className="px-4 pt-3 pb-2">
        <p className="text-[10px] uppercase tracking-wider mb-1.5" style={{ color: "#3f3f46" }}>
          Prompt
        </p>
        <p
          className="text-[11px] leading-5 font-mono"
          style={{ color: "#a1a1aa", fontFamily: "var(--font-jetbrains)" }}
        >
          You are a helpful customer support agent. Respond to:
          <br />
          <span style={{ color: "#d4d4d8" }}>
            &ldquo;My order hasn&apos;t arrived and it&apos;s been 2 weeks.&rdquo;
          </span>
        </p>
      </div>

      {/* Two model outputs side by side */}
      <div className="grid grid-cols-2 gap-px mx-4 mb-4 mt-1" style={{ background: "rgba(255,255,255,0.04)" }}>
        {/* GPT-4o */}
        <div className="p-3" style={{ background: "#0d0d0d" }}>
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-semibold" style={{ color: "#60a5fa" }}>GPT-4o</span>
            <span
              className="text-[10px] font-bold px-1.5 py-0.5 rounded"
              style={{ background: "rgba(96,165,250,0.12)", color: "#60a5fa" }}
            >
              92%
            </span>
          </div>
          <p className="text-[10px] leading-[1.6]" style={{ color: "#71717a" }}>
            I&apos;m sorry to hear that. Let me look into your order right away and find out what happened…
          </p>
        </div>

        {/* Claude 3.5 */}
        <div className="p-3" style={{ background: "#0d0d0d" }}>
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-semibold" style={{ color: "#3ecf8e" }}>Claude 3.5</span>
            <span
              className="text-[10px] font-bold px-1.5 py-0.5 rounded"
              style={{ background: "rgba(62,207,142,0.12)", color: "#3ecf8e" }}
            >
              87%
            </span>
          </div>
          <p className="text-[10px] leading-[1.6]" style={{ color: "#71717a" }}>
            That&apos;s frustrating, and I understand. I&apos;ll pull up your order details now and resolve this…
          </p>
        </div>
      </div>

      {/* Score bar */}
      <div className="px-4 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex-1 h-1 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.05)" }}>
            <div className="h-full rounded-full" style={{ width: "92%", background: "#60a5fa" }} />
          </div>
          <div className="flex-1 h-1 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.05)" }}>
            <div className="h-full rounded-full" style={{ width: "87%", background: "#3ecf8e" }} />
          </div>
        </div>
      </div>
    </div>
  );
}
