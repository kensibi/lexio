"use client";

import { useEffect, useRef, useState } from "react";
import { BarChart2, Check, GitBranch, ShieldCheck } from "lucide-react";
import { LexioLogo } from "@/components/layout/LexioLogo";

const features = [
  {
    icon: GitBranch,
    title: "Version every prompt",
    body: "Track stable and draft revisions. Roll back instantly. Never ship a broken prompt again.",
  },
  {
    icon: BarChart2,
    title: "Live invocation analytics",
    body: "See which prompts are called, when, and how fast. Paginated API access included.",
  },
  {
    icon: ShieldCheck,
    title: "Encrypted at rest",
    body: "Prompt templates stored with Vault-backed AES-256 encryption and scoped API keys.",
  },
];

const CODE = [
  { t: "keyword", v: "import" },
  { t: "plain", v: " { LexioClient } " },
  { t: "keyword", v: "from" },
  { t: "str", v: " 'lexio-sdk'" },
  { t: "plain", v: ";\n\n" },
  { t: "keyword", v: "const" },
  { t: "plain", v: " lexio = " },
  { t: "keyword", v: "new" },
  { t: "plain", v: " LexioClient({\n  apiKey: " },
  { t: "str", v: "process.env.LEXIO_API_KEY" },
  { t: "plain", v: ",\n});\n\n" },
  { t: "keyword", v: "const" },
  { t: "plain", v: " prompt = " },
  { t: "keyword", v: "await" },
  { t: "plain", v: " lexio.getPrompt(" },
  { t: "str", v: "'customer-reply'" },
  { t: "plain", v: ", {\n  customerName: " },
  { t: "str", v: "'Ada'" },
  { t: "plain", v: ",\n  issue: " },
  { t: "str", v: "'billing'" },
  { t: "plain", v: ",\n});" },
];

export default function LandingPage() {
  const [scrolled, setScrolled] = useState(false);
  const [formState, setFormState] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const scrollToSignup = (e: React.MouseEvent) => {
    e.preventDefault();
    document.getElementById("signup")?.scrollIntoView({ behavior: "smooth" });
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormState("loading");
    setErrorMsg("");
    const fd = new FormData(e.currentTarget);
    const body = {
      name: fd.get("name") as string,
      email: fd.get("email") as string,
      company: (fd.get("company") as string) || undefined,
      use_case: (fd.get("use_case") as string) || undefined,
    };
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_LEXIO_API_URL}/public/early-access`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      if (res.ok) {
        setFormState("success");
        formRef.current?.reset();
      } else {
        const data = (await res.json().catch(() => ({}))) as { detail?: string };
        setErrorMsg(data.detail ?? "Something went wrong. Please try again.");
        setFormState("error");
      }
    } catch {
      setErrorMsg("Network error. Please try again.");
      setFormState("error");
    }
  };

  return (
    <div style={{ background: "#111111", minHeight: "100vh", color: "#FAFAFA", fontFamily: "var(--font-sans, Inter, system-ui, sans-serif)" }}>
      {/* Nav */}
      <nav
        style={{
          position: "sticky",
          top: 0,
          zIndex: 50,
          background: "#111111",
          borderBottom: scrolled ? "1px solid #27272A" : "1px solid transparent",
          transition: "border-color 0.2s",
        }}
      >
        <div style={{ maxWidth: 1100, margin: "0 auto", padding: "0 24px", height: 60, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <LexioLogo size="md" />
          <button
            onClick={scrollToSignup}
            style={{ background: "#F59E0B", color: "#000", fontWeight: 700, fontSize: 14, padding: "8px 20px", borderRadius: 8, border: "none", cursor: "pointer" }}
          >
            Request early access
          </button>
        </div>
      </nav>

      {/* Hero */}
      <section style={{ minHeight: "calc(100vh - 60px)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", padding: "80px 24px" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 8, background: "rgba(245,158,11,0.08)", border: "1px solid #F59E0B", borderRadius: 999, padding: "5px 14px", marginBottom: 36 }}>
          <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#F59E0B", display: "inline-block" }} />
          <span style={{ color: "#F59E0B", fontSize: 11, fontWeight: 700, letterSpacing: "0.14em" }}>EARLY ACCESS</span>
        </div>

        <h1 style={{ fontSize: "clamp(2.5rem, 6vw, 4.5rem)", fontWeight: 800, lineHeight: 1.05, letterSpacing: "-0.02em", margin: "0 0 24px" }}>
          The prompt registry<br />
          built for{" "}
          <span style={{ color: "#F59E0B" }}>production.</span>
        </h1>

        <p style={{ color: "#A1A1AA", fontSize: 18, lineHeight: 1.65, maxWidth: 540, margin: "0 0 40px" }}>
          Version, evaluate, and ship prompts with confidence. Lexio gives your team a single
          controlled layer between your code and your LLMs.
        </p>

        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", justifyContent: "center", marginBottom: 48 }}>
          <button
            onClick={scrollToSignup}
            style={{ background: "#F59E0B", color: "#000", fontWeight: 700, fontSize: 15, padding: "13px 28px", borderRadius: 8, border: "none", cursor: "pointer" }}
          >
            Request access →
          </button>
          <a
            href="/docs"
            style={{ background: "transparent", color: "#FAFAFA", fontWeight: 600, fontSize: 15, padding: "13px 28px", borderRadius: 8, border: "1px solid #27272A", textDecoration: "none", display: "inline-flex", alignItems: "center" }}
          >
            View docs
          </a>
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
          {["Version control", "LLM evaluation", "Usage analytics"].map((label) => (
            <span
              key={label}
              style={{ border: "1px solid #27272A", borderRadius: 999, padding: "5px 14px", fontSize: 12, color: "#A1A1AA" }}
            >
              {label}
            </span>
          ))}
        </div>
      </section>

      {/* Features */}
      <section style={{ borderTop: "1px solid #27272A", padding: "80px 24px" }}>
        <div style={{ maxWidth: 1100, margin: "0 auto" }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
              gap: 16,
            }}
          >
            {features.map(({ icon: Icon, title, body }) => (
              <div
                key={title}
                style={{ background: "#18181B", border: "1px solid #27272A", borderRadius: 12, padding: "28px 24px" }}
              >
                <div style={{ width: 40, height: 40, borderRadius: 8, background: "rgba(245,158,11,0.08)", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 18 }}>
                  <Icon size={20} color="#F59E0B" />
                </div>
                <h3 style={{ fontWeight: 700, fontSize: 16, margin: "0 0 10px" }}>{title}</h3>
                <p style={{ color: "#A1A1AA", fontSize: 14, lineHeight: 1.6, margin: 0 }}>{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Code snippet */}
      <section style={{ padding: "80px 24px", borderTop: "1px solid #27272A" }}>
        <div
          style={{
            maxWidth: 1100,
            margin: "0 auto",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
            gap: 48,
            alignItems: "center",
          }}
        >
          <div>
            <span style={{ color: "#F59E0B", fontSize: 12, fontWeight: 700, letterSpacing: "0.1em", display: "block", marginBottom: 16 }}>SDK</span>
            <h2 style={{ fontSize: "clamp(1.6rem, 3vw, 2.2rem)", fontWeight: 800, lineHeight: 1.1, letterSpacing: "-0.01em", margin: "0 0 16px" }}>
              Fetch live prompts<br />in one line.
            </h2>
            <p style={{ color: "#A1A1AA", fontSize: 15, lineHeight: 1.65, margin: 0 }}>
              Integrate in seconds. The SDK handles caching, retries, and variable interpolation automatically.
            </p>
          </div>

          <pre
            style={{
              background: "#0D0D0D",
              border: "1px solid #27272A",
              borderRadius: 12,
              padding: "28px 24px",
              margin: 0,
              overflowX: "auto",
              fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
              fontSize: 13,
              lineHeight: 1.75,
              color: "#FAFAFA",
            }}
          >
            <code>
              {CODE.map((tok, i) => (
                <span
                  key={i}
                  style={{
                    color: tok.t === "keyword" ? "#A78BFA" : tok.t === "str" ? "#F59E0B" : "#FAFAFA",
                    whiteSpace: "pre",
                  }}
                >
                  {tok.v}
                </span>
              ))}
            </code>
          </pre>
        </div>
      </section>

      {/* Early access signup */}
      <section id="signup" style={{ borderTop: "1px solid #27272A", padding: "100px 24px" }}>
        <div style={{ maxWidth: 520, margin: "0 auto" }}>
          <h2 style={{ fontSize: "clamp(2rem, 4vw, 2.8rem)", fontWeight: 800, letterSpacing: "-0.02em", margin: "0 0 12px", textAlign: "center" }}>
            Get early access.
          </h2>
          <p style={{ color: "#A1A1AA", fontSize: 15, lineHeight: 1.65, textAlign: "center", margin: "0 0 40px" }}>
            We&apos;re onboarding a limited number of teams. Leave your details and we&apos;ll be in touch.
          </p>

          {formState === "success" ? (
            <div style={{ background: "#18181B", border: "1px solid #27272A", borderRadius: 12, padding: "48px 32px", textAlign: "center" }}>
              <div style={{ width: 52, height: 52, borderRadius: "50%", background: "rgba(245,158,11,0.1)", border: "1px solid #F59E0B", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 20px" }}>
                <Check size={24} color="#F59E0B" />
              </div>
              <h3 style={{ fontWeight: 800, fontSize: 20, margin: "0 0 10px" }}>You&apos;re on the list.</h3>
              <p style={{ color: "#A1A1AA", fontSize: 14, margin: 0 }}>We&apos;ll reach out as soon as your spot opens up.</p>
            </div>
          ) : (
            <form ref={formRef} onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6, color: "#FAFAFA" }}>Full name</label>
                <input
                  name="name"
                  type="text"
                  required
                  placeholder="Ada Lovelace"
                  style={{ width: "100%", background: "#18181B", border: "1px solid #27272A", borderRadius: 8, padding: "11px 14px", fontSize: 14, color: "#FAFAFA", outline: "none", boxSizing: "border-box" }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6, color: "#FAFAFA" }}>Work email</label>
                <input
                  name="email"
                  type="email"
                  required
                  placeholder="ada@example.com"
                  style={{ width: "100%", background: "#18181B", border: "1px solid #27272A", borderRadius: 8, padding: "11px 14px", fontSize: 14, color: "#FAFAFA", outline: "none", boxSizing: "border-box" }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6, color: "#FAFAFA" }}>
                  Company <span style={{ color: "#71717A", fontWeight: 400 }}>(optional)</span>
                </label>
                <input
                  name="company"
                  type="text"
                  placeholder="Acme Corp"
                  style={{ width: "100%", background: "#18181B", border: "1px solid #27272A", borderRadius: 8, padding: "11px 14px", fontSize: 14, color: "#FAFAFA", outline: "none", boxSizing: "border-box" }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6, color: "#FAFAFA" }}>
                  What are you building? <span style={{ color: "#71717A", fontWeight: 400 }}>(optional)</span>
                </label>
                <textarea
                  name="use_case"
                  rows={3}
                  placeholder="What are you building with LLMs?"
                  style={{ width: "100%", background: "#18181B", border: "1px solid #27272A", borderRadius: 8, padding: "11px 14px", fontSize: 14, color: "#FAFAFA", outline: "none", resize: "vertical", boxSizing: "border-box", fontFamily: "inherit" }}
                />
              </div>
              {formState === "error" && (
                <p style={{ color: "#F87171", fontSize: 13, margin: 0 }}>{errorMsg}</p>
              )}
              <button
                type="submit"
                disabled={formState === "loading"}
                style={{ background: "#F59E0B", color: "#000", fontWeight: 700, fontSize: 16, height: 50, borderRadius: 8, border: "none", cursor: formState === "loading" ? "not-allowed" : "pointer", opacity: formState === "loading" ? 0.7 : 1, marginTop: 4 }}
              >
                {formState === "loading" ? "Submitting…" : "Request access →"}
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Footer */}
      <footer style={{ borderTop: "1px solid #27272A", padding: "32px 24px", textAlign: "center" }}>
        <p style={{ color: "#71717A", fontSize: 13, margin: 0 }}>© 2026 Lexio. All rights reserved.</p>
      </footer>
    </div>
  );
}
