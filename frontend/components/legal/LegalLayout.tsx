import Link from "next/link";
import type { ReactNode } from "react";
import { LexioLogo } from "@/components/layout/LexioLogo";
import { CONTACT_EMAIL, LEGAL_EFFECTIVE_DATE } from "@/lib/legal";

export function ContactLink() {
  return (
    <a href={`mailto:${CONTACT_EMAIL}`} style={{ color: "var(--primary)" }}>
      {CONTACT_EMAIL}
    </a>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold mb-3" style={{ color: "var(--foreground)" }}>
        {title}
      </h2>
      <div className="space-y-3 leading-relaxed [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:space-y-1.5">
        {children}
      </div>
    </section>
  );
}

export function LegalLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ background: "var(--background)", color: "var(--foreground)", minHeight: "100vh" }}>
      <header style={{ borderBottom: "1px solid var(--panel-border)" }}>
        <div className="mx-auto flex h-[60px] max-w-3xl items-center justify-between px-6">
          <Link href="/" aria-label="Lexio home">
            <LexioLogo size="md" />
          </Link>
          <Link href="/" className="text-sm" style={{ color: "var(--text-soft)" }}>
            &larr; Back to home
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-6 py-12" style={{ color: "var(--text-soft)" }}>
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight" style={{ color: "var(--foreground)" }}>
          {title}
        </h1>
        <p className="mt-2 text-sm">Effective date: {LEGAL_EFFECTIVE_DATE}</p>
        {children}
      </main>
      <footer style={{ borderTop: "1px solid var(--panel-border)" }}>
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-6 py-8 text-sm" style={{ color: "var(--text-soft)" }}>
          <span>&copy; 2026 Lexio</span>
          <nav className="flex gap-5">
            <Link href="/privacy">Privacy Policy</Link>
            <Link href="/terms">Terms of Service</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
