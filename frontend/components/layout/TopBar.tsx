"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { Search, Menu } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

const LABELS: Record<string, string> = {
  dashboard:  "Dashboard",
  prompts:    "Prompts",
  compare:    "Compare",
  usage:      "Usage",
  "api-keys": "API Keys",
  webhooks:   "Webhooks",
  team:       "Team",
  billing:    "Billing",
  new:        "New Prompt",
};

function useBreadcrumbs() {
  const pathname = usePathname();
  const segments = pathname.replace(/^\/app\//, "").split("/").filter(Boolean);
  return segments.map((seg, i) => {
    const href = "/app/" + segments.slice(0, i + 1).join("/");
    const label = LABELS[seg] ?? seg.replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());
    return { href, label, isLast: i === segments.length - 1 };
  });
}

interface TopBarProps {
  userInitials: string;
  userEmail: string;
  onMenuToggle?: () => void;
}

export function TopBar({ userInitials, userEmail, onMenuToggle }: TopBarProps) {
  const crumbs = useBreadcrumbs();

  function openPalette() {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
  }

  return (
    <header
      className="h-12 flex items-center justify-between px-3 sm:px-6 flex-shrink-0 border-b"
      style={{ background: "var(--sidebar)", borderColor: "var(--sidebar-border)" }}
    >
      {/* Left: hamburger (mobile) + breadcrumb */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          onClick={onMenuToggle}
          className="md:hidden flex-shrink-0 p-1.5 rounded-md transition-colors hover:bg-sidebar-accent"
          style={{ color: "var(--sidebar-foreground)" }}
          aria-label="Toggle menu"
        >
          <Menu className="w-4 h-4" />
        </button>

        <nav className="flex items-center gap-1.5 text-[12px] min-w-0 overflow-hidden">
          {crumbs.map((c, i) => (
            <span key={c.href} className="flex items-center gap-1.5 flex-shrink-0">
              {i > 0 && <span style={{ color: "var(--text-subtle)" }}>/</span>}
              {c.isLast ? (
                <span style={{ color: "var(--foreground)" }} className="font-medium truncate max-w-[120px] sm:max-w-none">{c.label}</span>
              ) : (
                <Link href={c.href} className="transition-colors hover:opacity-80 hidden sm:inline" style={{ color: "var(--text-subtle)" }}>
                  {c.label}
                </Link>
              )}
            </span>
          ))}
        </nav>
      </div>

      {/* Right side */}
      <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
        <button
          onClick={openPalette}
          className="hidden sm:flex items-center gap-2 px-3 h-7 rounded-md text-[11px] border transition-colors hover:bg-sidebar-accent"
          style={{ background: "var(--layer-low)", borderColor: "var(--panel-border)", color: "var(--text-soft)" }}
        >
          <Search className="w-3 h-3" />
          <span>Search</span>
          <kbd className="ml-1 font-mono" style={{ color: "var(--text-subtle)" }}>⌘K</kbd>
        </button>

        {/* Mobile search icon only */}
        <button
          onClick={openPalette}
          className="sm:hidden p-1.5 rounded-md transition-colors hover:bg-sidebar-accent"
          style={{ color: "var(--sidebar-foreground)" }}
          aria-label="Search"
        >
          <Search className="w-4 h-4" />
        </button>

        <Link
          href="/app/compare"
          className="flex items-center gap-1.5 h-7 px-3 rounded-md text-[12px] font-medium text-white transition-opacity hover:opacity-90"
          style={{ background: "linear-gradient(135deg, #7c3aed, #6d28d9)" }}
        >
          Deploy
        </Link>

        <Avatar className="w-7 h-7 cursor-pointer">
          <AvatarFallback
            className="text-[10px] font-semibold"
            style={{ background: "rgba(139,92,246,0.15)", color: "#8b5cf6" }}
            title={userEmail}
          >
            {userInitials}
          </AvatarFallback>
        </Avatar>
      </div>
    </header>
  );
}
