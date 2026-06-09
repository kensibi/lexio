import Link from "next/link";
import { LexioLogo } from "@/components/layout/LexioLogo";

export default function Home() {
  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ background: "#FAF9F7" }}
    >
      {/* Top nav */}
      <nav className="flex items-center justify-between px-8 py-5 max-w-5xl mx-auto w-full">
        <LexioLogo size="md" />
        <Link
          href="/login"
          className="text-sm font-medium transition-colors hover:opacity-70"
          style={{ color: "#6b6b6b" }}
        >
          Sign in
        </Link>
      </nav>

      {/* Hero */}
      <main className="flex-1 flex flex-col items-center justify-center px-6 text-center">
        <div className="max-w-[560px] mx-auto">
          {/* Badge */}
          <div className="inline-flex items-center gap-2 mb-8">
            <span
              className="text-[11px] font-medium tracking-widest uppercase px-3 py-1 rounded-full border"
              style={{
                color: "#3ecf8e",
                borderColor: "rgba(62,207,142,0.3)",
                background: "rgba(62,207,142,0.07)",
              }}
            >
              LLM Evaluation Platform
            </span>
          </div>

          {/* Headline */}
          <h1
            className="text-[3.25rem] leading-[1.1] mb-6 tracking-[-0.04em]"
            style={{
              color: "#1a1a1a",
              fontFamily: "var(--font-display)",
            }}
          >
            Evaluate prompts
            <br />
            with{" "}
            <span
              style={{
                fontStyle: "italic",
                background: "linear-gradient(135deg, #3ecf8e 0%, #22c55e 100%)",
                WebkitBackgroundClip: "text",
                WebkitTextFillColor: "transparent",
              }}
            >
              precision.
            </span>
          </h1>

          {/* Subtext */}
          <p
            className="text-[1.0625rem] leading-[1.7] mb-10 mx-auto max-w-[400px]"
            style={{ color: "#6b6b6b" }}
          >
            Compare model outputs, version your prompts, and catch regressions
            before they reach production.
          </p>

          {/* CTAs */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              href="/signup"
              className="flex items-center justify-center gap-2 w-full sm:w-auto px-7 h-12 rounded-full text-[0.9375rem] font-semibold text-white transition-all hover:opacity-90 hover:shadow-lg"
              style={{
                background: "#1a1a1a",
                boxShadow: "0 1px 2px rgba(0,0,0,0.12)",
              }}
            >
              Get started for free
            </Link>
            <Link
              href="/login"
              className="flex items-center justify-center gap-2 w-full sm:w-auto px-7 h-12 rounded-full text-[0.9375rem] font-medium border transition-all hover:bg-white hover:shadow-sm"
              style={{
                color: "#1a1a1a",
                borderColor: "#e0e0e0",
                background: "rgba(255,255,255,0.6)",
              }}
            >
              Sign in
            </Link>
          </div>

          {/* Divider */}
          <div className="flex items-center gap-4 my-10 max-w-[320px] mx-auto">
            <div className="flex-1 h-px" style={{ background: "#e8e8e5" }} />
            <span className="text-xs" style={{ color: "#b0b0b0" }}>
              trusted by engineering teams
            </span>
            <div className="flex-1 h-px" style={{ background: "#e8e8e5" }} />
          </div>

          {/* Feature trio */}
          <div className="grid grid-cols-3 gap-6 text-center">
            {[
              { icon: "⇄", label: "Model comparison" },
              { icon: "◎", label: "LLM-as-judge scoring" },
              { icon: "⊞", label: "Prompt versioning" },
            ].map(({ icon, label }) => (
              <div key={label} className="flex flex-col items-center gap-2">
                <span
                  className="text-lg"
                  style={{ color: "#3ecf8e" }}
                >
                  {icon}
                </span>
                <span
                  className="text-[12px] leading-tight"
                  style={{ color: "#8a8a8a" }}
                >
                  {label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="px-8 py-6 flex items-center justify-between max-w-5xl mx-auto w-full">
        <p className="text-[11px]" style={{ color: "#b0b0b0" }}>
          © 2025 Lexio
        </p>
        <div className="flex gap-5">
          {["Terms", "Privacy"].map((t) => (
            <span
              key={t}
              className="text-[11px] cursor-pointer hover:opacity-70 transition-opacity"
              style={{ color: "#b0b0b0" }}
            >
              {t}
            </span>
          ))}
        </div>
      </footer>
    </div>
  );
}
