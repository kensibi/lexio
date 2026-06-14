"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  LayoutDashboard, FileText, Columns2, BarChart2,
  Key, Users, CreditCard, Plus, Search,
} from "lucide-react";

interface CommandItem {
  id: string;
  label: string;
  description?: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  action: () => void;
  keywords?: string;
}

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const commands: CommandItem[] = [
    { id: "dashboard",  label: "Dashboard",       icon: LayoutDashboard, action: () => router.push("/app/dashboard"),          keywords: "home overview" },
    { id: "prompts",    label: "Prompts",          icon: FileText,        action: () => router.push("/app/prompts"),             keywords: "library" },
    { id: "new-prompt", label: "New Prompt",       icon: Plus,            action: () => router.push("/app/prompts/new"),         keywords: "create add" },
    { id: "compare",    label: "Compare",          icon: Columns2,        action: () => router.push("/app/compare"),             keywords: "run eval test" },
    { id: "usage",      label: "Usage",            icon: BarChart2,       action: () => router.push("/app/usage"),               keywords: "tokens cost analytics" },
    { id: "api-keys",   label: "API Keys",         icon: Key,             action: () => router.push("/app/settings/api-keys"),   keywords: "settings keys" },
    { id: "team",       label: "Team",             icon: Users,           action: () => router.push("/app/settings/team"),       keywords: "members invite" },
    { id: "billing",    label: "Billing",          icon: CreditCard,      action: () => router.push("/app/settings/billing"),    keywords: "plan upgrade payment" },
  ];

  const filtered = query.trim()
    ? commands.filter(c =>
        c.label.toLowerCase().includes(query.toLowerCase()) ||
        (c.keywords ?? "").toLowerCase().includes(query.toLowerCase())
      )
    : commands;

  const run = useCallback((item: CommandItem) => {
    item.action();
    setOpen(false);
    setQuery("");
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setOpen(o => !o);
      }
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[15vh]"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
      onClick={() => { setOpen(false); setQuery(""); }}
    >
      <div
        className="w-full max-w-[520px] rounded-xl overflow-hidden shadow-2xl"
        style={{ background: "#1f1f1f", border: "1px solid #2f2f2f" }}
        onClick={e => e.stopPropagation()}
      >
        {/* Search input */}
        <div className="flex items-center gap-3 px-4 py-3 border-b" style={{ borderColor: "#2f2f2f" }}>
          <Search className="w-4 h-4 flex-shrink-0" style={{ color: "#52525b" }} />
          <input
            autoFocus
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search pages and actions…"
            className="flex-1 bg-transparent outline-none text-[13px]"
            style={{ color: "#ededed" }}
          />
          <kbd className="text-[10px] px-1.5 py-0.5 rounded font-mono" style={{ background: "#2a2a2a", color: "#52525b" }}>esc</kbd>
        </div>

        {/* Results */}
        <div className="py-2 max-h-[320px] overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="px-4 py-3 text-[12px]" style={{ color: "#52525b" }}>No results for &ldquo;{query}&rdquo;</p>
          ) : (
            filtered.map(item => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => run(item)}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[#2a2a2a]"
                >
                  <div className="w-7 h-7 rounded flex items-center justify-center flex-shrink-0" style={{ background: "#2a2a2a" }}>
                    <Icon className="w-3.5 h-3.5" style={{ color: "#71717a" }} />
                  </div>
                  <span className="text-[13px]" style={{ color: "#ededed" }}>{item.label}</span>
                  {item.description && (
                    <span className="text-[11px] ml-auto" style={{ color: "#52525b" }}>{item.description}</span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t flex items-center gap-4" style={{ borderColor: "#2f2f2f" }}>
          <span className="text-[10px]" style={{ color: "#3f3f3f" }}>
            <kbd className="font-mono">↵</kbd> select · <kbd className="font-mono">esc</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}
