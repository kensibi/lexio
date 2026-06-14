"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { Search } from "lucide-react";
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
}

export function TopBar({ userInitials, userEmail }: TopBarProps) {
  const crumbs = useBreadcrumbs();

  function openPalette() {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
  }

  return (
    <header
      className="h-12 flex items-center justify-between px-6 flex-shrink-0 border-b"
      style={{ background: "#1a1a1a", borderColor: "#2d2d2d" }}
    >
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-[12px]">
        {crumbs.map((c, i) => (
          <span key={c.href} className="flex items-center gap-1.5">
            {i > 0 && <span style={{ color: "#383838" }}>/</span>}
            {c.isLast ? (
              <span style={{ color: "#e0e0e0" }} className="font-medium">{c.label}</span>
            ) : (
              <Link href={c.href} className="transition-colors hover:opacity-80" style={{ color: "#606060" }}>
                {c.label}
              </Link>
            )}
          </span>
        ))}
      </nav>

      {/* Right side */}
      <div className="flex items-center gap-3">
        <button
          onClick={openPalette}
          className="flex items-center gap-2 px-3 h-7 rounded-md text-[11px] border transition-colors hover:border-[#3d3d3d]"
          style={{ background: "#222222", borderColor: "#2d2d2d", color: "#606060" }}
        >
          <Search className="w-3 h-3" />
          <span>Search</span>
          <kbd className="ml-1 font-mono" style={{ color: "#404040" }}>⌘K</kbd>
        </button>

        <Link
          href="/app/compare"
          className="flex items-center gap-1.5 h-7 px-3 rounded-md text-[12px] font-medium text-white transition-opacity hover:opacity-90"
          style={{ background: "#3b82f6" }}
        >
          Deploy
        </Link>

        <Avatar className="w-7 h-7 cursor-pointer">
          <AvatarFallback
            className="text-[10px] font-semibold"
            style={{ background: "rgba(59,130,246,0.15)", color: "#3b82f6" }}
            title={userEmail}
          >
            {userInitials}
          </AvatarFallback>
        </Avatar>
      </div>
    </header>
  );
}
