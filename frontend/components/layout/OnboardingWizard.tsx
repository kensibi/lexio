"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LexioLogo } from "./LexioLogo";
import { ArrowRight, FileText, Play, Key } from "lucide-react";

const STEPS = [
  {
    icon: FileText,
    title: "Create your first prompt",
    body: "Prompts are the core of Lexio. Version them, tag them, and run evaluations against any model.",
    action: "/app/prompts/new",
    cta: "Create a prompt →",
  },
  {
    icon: Play,
    title: "Run your first comparison",
    body: "Send a prompt to multiple models simultaneously and compare outputs side-by-side with scoring.",
    action: "/app/compare",
    cta: "Run a comparison →",
  },
  {
    icon: Key,
    title: "Get your API key",
    body: "Integrate Lexio into your CI pipeline or call evaluations programmatically from your codebase.",
    action: "/app/settings/api-keys",
    cta: "Generate API key →",
  },
];

export function OnboardingWizard() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [visible, setVisible] = useState(() => {
    if (typeof window === "undefined") return false;
    return !localStorage.getItem("lexio_onboarding_done");
  });

  function dismiss() {
    localStorage.setItem("lexio_onboarding_done", "1");
    setVisible(false);
  }

  function handleCta() {
    const target = STEPS[step].action;
    if (step < STEPS.length - 1) {
      setStep(s => s + 1);
    } else {
      dismiss();
    }
    router.push(target);
  }

  if (!visible) return null;

  const current = STEPS[step];
  const Icon = current.icon;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center"
      style={{ background: "rgba(0,0,0,0.65)", backdropFilter: "blur(6px)" }}
    >
      <div
        className="w-full max-w-[440px] rounded-2xl overflow-hidden shadow-2xl"
        style={{ background: "#0e0f1a", border: "1px solid rgba(255,255,255,0.06)" }}
      >
        {/* Header */}
        <div className="px-7 pt-7 pb-5">
          <div className="flex items-center justify-between mb-6">
            <LexioLogo size="sm" />
            <button onClick={dismiss} className="text-[11px] transition-colors hover:opacity-70" style={{ color: "#7878a0" }}>
              Skip setup
            </button>
          </div>

          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center mb-4"
            style={{ background: "rgba(139,92,246,0.12)" }}
          >
            <Icon className="w-5 h-5" style={{ color: "#8b5cf6" }} />
          </div>

          <h2 className="text-[18px] font-semibold mb-2" style={{ color: "#eeeeff" }}>
            {current.title}
          </h2>
          <p className="text-[13px] leading-relaxed" style={{ color: "#7878a0" }}>
            {current.body}
          </p>
        </div>

        {/* Step dots */}
        <div className="flex gap-1.5 px-7 pb-5">
          {STEPS.map((_, i) => (
            <div
              key={i}
              className="h-1 rounded-full transition-all"
              style={{
                width: i === step ? 20 : 6,
                background: i === step ? "#8b5cf6" : "rgba(255,255,255,0.06)",
              }}
            />
          ))}
        </div>

        {/* Footer */}
        <div className="px-7 pb-7 flex items-center justify-between">
          <span className="text-[11px]" style={{ color: "#606080" }}>
            {step + 1} of {STEPS.length}
          </span>
          <button
            onClick={handleCta}
            className="flex items-center gap-2 px-4 h-9 rounded-md text-[13px] font-medium text-white transition-opacity hover:opacity-90"
            style={{ background: "#8b5cf6" }}
          >
            {current.cta}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
