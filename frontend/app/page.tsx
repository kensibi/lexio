import Link from "next/link";
import { BarChart2, CheckCircle2, FileText, GitBranch, Lock, Plus, ShieldCheck } from "lucide-react";
import { LexioLogo } from "@/components/layout/LexioLogo";

const features = [
  {
    icon: Lock,
    title: "Encrypted prompt IP",
    description: "Store prompt templates with Vault-backed encryption and scoped access controls.",
  },
  {
    icon: GitBranch,
    title: "Version every change",
    description: "Track stable and draft revisions, compare releases, and roll back fast.",
  },
  {
    icon: CheckCircle2,
    title: "Quality gates",
    description: "Score model outputs and catch prompt regressions before deployment.",
  },
  {
    icon: BarChart2,
    title: "Operational analytics",
    description: "Monitor volume, latency, cost, and quality across prompt workflows.",
  },
];

export default function Home() {
  return (
    <div className="min-h-screen overflow-hidden text-foreground dark" style={{ background: "#0b0e14" }}>
      <div className="pointer-events-none fixed inset-0 grid-bg opacity-70" />

      <nav className="relative z-10 mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6">
        <LexioLogo size="md" />
        <div className="flex items-center gap-3">
          <Link href="/login" className="text-[13px] font-medium transition-colors hover:text-foreground" style={{ color: "var(--text-soft)" }}>
            Sign in
          </Link>
          <Link
            href="/signup"
            className="inline-flex h-9 items-center rounded-[7px] px-4 text-[13px] font-bold transition-opacity hover:opacity-90"
            style={{ background: "#00d4a8", color: "#0b0e14" }}
          >
            Get started
          </Link>
        </div>
      </nav>

      <main className="relative z-10">
        <section className="mx-auto grid min-h-[calc(100vh-68px)] max-w-7xl items-center gap-10 px-4 pb-12 pt-8 sm:px-6 lg:grid-cols-[0.72fr_1fr] lg:pb-16">
          <div className="max-w-xl">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-[11px]" style={{ background: "rgba(0,212,168,0.06)", borderColor: "rgba(0,212,168,0.16)", color: "#00d4a8" }}>
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              LLM prompt operations
            </div>
            <h1 className="text-4xl font-bold leading-[1.05] tracking-tight text-foreground sm:text-5xl lg:text-6xl">
              Prompt registry for production AI
            </h1>
            <p className="mt-6 max-w-lg text-[16px] leading-7" style={{ color: "var(--text-soft)" }}>
              Lexio gives engineering teams one controlled place to version prompts, compare models,
              evaluate quality, and monitor cost before changes reach users.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link
                href="/signup"
                className="inline-flex h-11 items-center justify-center rounded-[7px] px-5 text-[14px] font-bold transition-opacity hover:opacity-90"
                style={{ background: "#00d4a8", color: "#0b0e14" }}
              >
                Start for free
              </Link>
              <Link
                href="/login"
                className="inline-flex h-11 items-center justify-center rounded-[7px] border px-5 text-[14px] font-semibold transition-colors hover:bg-white/5"
                style={{ borderColor: "var(--panel-border)", color: "var(--foreground)" }}
              >
                Sign in
              </Link>
            </div>
            <div className="mt-8 flex flex-wrap gap-2">
              {["Version control", "Evaluation workflows", "Usage analytics"].map(label => (
                <span key={label} className="rounded-full border px-3 py-1.5 text-[12px]" style={{ borderColor: "var(--panel-border)", color: "var(--text-soft)" }}>
                  {label}
                </span>
              ))}
            </div>
          </div>

          <div className="relative min-w-0">
            <div className="overflow-hidden rounded-[10px] border shadow-2xl" style={{ background: "#0d1018", borderColor: "#1a2238", boxShadow: "0 28px 80px rgba(0,0,0,0.38)" }}>
              <div className="flex h-[54px] items-center justify-between border-b px-4" style={{ borderColor: "#1a2238", background: "#0d1018" }}>
                <div className="flex items-center gap-3">
                  <LexioLogo size="sm" />
                  <span className="font-mono text-[13px] font-bold text-foreground">Prompt Registry</span>
                </div>
                <button className="inline-flex h-8 items-center gap-1.5 rounded-[7px] px-3 text-[12px] font-bold" style={{ background: "#00d4a8", color: "#0b0e14" }}>
                  <Plus className="h-3.5 w-3.5" />
                  New
                </button>
              </div>
              <div className="grid min-h-[520px] grid-cols-[168px_1fr]">
                <aside className="hidden border-r p-3 sm:block" style={{ background: "#0d1018", borderColor: "#1a2238" }}>
                  {[
                    ["Prompts", "", true],
                    ["Snippets", "", false],
                    ["Tools", "", false],
                    ["Evaluations", "", false],
                    ["A/B Tests", "", false],
                    ["Analytics", "", false],
                  ].map(([label, badge, active]) => (
                    <div
                      key={String(label)}
                      className="mb-1 flex items-center justify-between rounded-[7px] px-3 py-2 font-mono text-[11px]"
                      style={{
                        background: active ? "rgba(0,212,168,0.07)" : "transparent",
                        color: active ? "#e8f0ff" : "#5a6a8a",
                      }}
                    >
                      <span>{label}</span>
                      {badge && <span className="rounded-full px-2 py-0.5 text-[9px]" style={{ background: "rgba(0,212,168,0.12)", color: "#00d4a8" }}>{badge}</span>}
                    </div>
                  ))}
                </aside>

                <section className="min-w-0 p-4 sm:p-6">
                  <div className="mb-5 grid gap-3 sm:grid-cols-4">
                    {[
                      ["Prompts", "-"],
                      ["Prod", "-"],
                      ["Quality", "-"],
                      ["Runs", "-"],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-[9px] border p-3" style={{ background: "#0f1520", borderColor: "#1a2238" }}>
                        <p className="text-[10px]" style={{ color: "#5a6a8a" }}>{label}</p>
                        <p className="mt-2 font-mono text-[20px] font-bold" style={{ color: label === "Quality" ? "#00d4a8" : "#e8f0ff" }}>{value}</p>
                      </div>
                    ))}
                  </div>
                  <div className="grid min-h-[286px] place-items-center rounded-[9px] border px-6 text-center" style={{ borderColor: "#1a2238", background: "#090c12" }}>
                    <div>
                      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-[9px]" style={{ background: "rgba(0,212,168,0.08)", color: "#00d4a8" }}>
                        <FileText className="h-5 w-5" />
                      </div>
                      <p className="text-[14px] font-semibold text-foreground">Your workspace data appears here</p>
                      <p className="mt-2 max-w-sm text-[12px] leading-5" style={{ color: "#5a6a8a" }}>
                        Sign in to load prompts, versions, comparison scores, and usage metrics from the API.
                      </p>
                    </div>
                  </div>
                </section>
              </div>
            </div>
          </div>
        </section>

        <section className="border-t px-4 py-16 sm:px-6" style={{ borderColor: "var(--panel-border)" }}>
          <div className="mx-auto max-w-7xl">
            <div className="mb-8 max-w-2xl">
              <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.12em]" style={{ color: "#00d4a8" }}>Platform</p>
              <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">Control the full prompt lifecycle</h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {features.map(feature => {
                const Icon = feature.icon;
                return (
                  <div key={feature.title} className="rounded-[8px] border p-5" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
                    <div className="mb-4 flex h-9 w-9 items-center justify-center rounded-[7px]" style={{ background: "rgba(0,212,168,0.08)", color: "#00d4a8" }}>
                      <Icon className="h-4 w-4" />
                    </div>
                    <h3 className="text-[14px] font-bold text-foreground">{feature.title}</h3>
                    <p className="mt-2 text-[12px] leading-5" style={{ color: "var(--text-soft)" }}>{feature.description}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="px-4 py-14 sm:px-6">
          <div className="mx-auto flex max-w-7xl flex-col gap-5 rounded-[10px] border p-6 sm:flex-row sm:items-center sm:justify-between" style={{ background: "#0f1520", borderColor: "#1a2238" }}>
            <div>
              <div className="mb-2 flex items-center gap-2 text-[12px]" style={{ color: "#00d4a8" }}>
                <ShieldCheck className="h-4 w-4" />
                Vault encryption, RLS access, BYOK provider keys
              </div>
              <h2 className="text-xl font-bold text-foreground">Build prompt changes with production discipline.</h2>
            </div>
            <Link
              href="/signup"
              className="inline-flex h-10 items-center justify-center rounded-[7px] px-5 text-[13px] font-bold transition-opacity hover:opacity-90"
              style={{ background: "#00d4a8", color: "#0b0e14" }}
            >
              Get started
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
