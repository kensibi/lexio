"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard, FileText, Columns2, BarChart2,
  Key, Webhook, Users, CreditCard, ExternalLink,
  LogOut, ChevronDown,
} from "lucide-react";
import { LexioLogo } from "./LexioLogo";
import { createClient } from "@/lib/supabase";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import type { Plan } from "@/types";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
}

const mainNav: NavItem[] = [
  { href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/app/prompts",   label: "Prompts",   icon: FileText },
  { href: "/app/compare",   label: "Compare",   icon: Columns2 },
  { href: "/app/usage",     label: "Usage",     icon: BarChart2 },
];

const settingsNav: NavItem[] = [
  { href: "/app/settings/api-keys", label: "API Keys",  icon: Key },
  { href: "/app/settings/webhooks", label: "Webhooks",  icon: Webhook },
  { href: "/app/settings/team",     label: "Team",      icon: Users },
  { href: "/app/settings/billing",  label: "Billing",   icon: CreditCard },
];

const planColors: Record<Plan, { bg: string; text: string }> = {
  free:       { bg: "#252525", text: "#606060" },
  pro:        { bg: "rgba(59,130,246,0.12)", text: "#3b82f6" },
  team:       { bg: "rgba(96,165,250,0.12)", text: "#60a5fa" },
  enterprise: { bg: "rgba(167,139,250,0.12)", text: "#a78bfa" },
};

interface SidebarProps {
  orgName: string;
  plan: Plan;
  userEmail: string;
  userInitials: string;
}

export function Sidebar({ orgName, plan, userEmail, userInitials }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const supabase = createClient();

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.push("/login");
  }

  function isActive(href: string) {
    if (href === "/app/dashboard") return pathname === href;
    return pathname.startsWith(href);
  }

  const pc = planColors[plan];

  return (
    <aside
      className="fixed inset-y-0 left-0 flex flex-col w-[240px] z-50"
      style={{ background: "#1a1a1a", borderRight: "1px solid #2d2d2d" }}
    >
      {/* Logo */}
      <div className="h-12 flex items-center px-5" style={{ borderBottom: "1px solid #2d2d2d" }}>
        <LexioLogo size="md" />
      </div>

      {/* Org switcher */}
      <div className="px-3 py-3" style={{ borderBottom: "1px solid #2d2d2d" }}>
        <button
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg transition-colors hover:bg-[#242424] group"
        >
          <div
            className="w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0 text-[10px] font-bold"
            style={{ background: "rgba(59,130,246,0.15)", color: "#3b82f6" }}
          >
            {orgName.charAt(0).toUpperCase()}
          </div>
          <span className="text-[12px] font-medium truncate flex-1 text-left" style={{ color: "#e0e0e0" }}>
            {orgName}
          </span>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <span
              className="text-[10px] font-medium px-1.5 py-0.5 rounded"
              style={{ background: pc.bg, color: pc.text }}
            >
              {plan.charAt(0).toUpperCase() + plan.slice(1)}
            </span>
            <ChevronDown className="w-3 h-3" style={{ color: "#404040" }} />
          </div>
        </button>
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-3 px-3">
        {/* Main */}
        <p className="text-[10px] font-semibold px-2 mb-1.5 tracking-widest uppercase" style={{ color: "#383838" }}>
          Main
        </p>
        <ul className="space-y-0.5 mb-5">
          {mainNav.map(item => {
            const active = isActive(item.href);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={`nav-item flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium ${active ? "nav-active" : "hover:bg-[#222222]"}`}
                  style={{ color: active ? "#f0f0f0" : "#606060" }}
                >
                  <Icon className="w-3.5 h-3.5 flex-shrink-0" style={{ color: active ? "#3b82f6" : "#505050" }} />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>

        {/* Settings */}
        <p className="text-[10px] font-semibold px-2 mb-1.5 tracking-widest uppercase" style={{ color: "#383838" }}>
          Settings
        </p>
        <ul className="space-y-0.5">
          {settingsNav.map(item => {
            const active = isActive(item.href);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={`nav-item flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium ${active ? "nav-active" : "hover:bg-[#222222]"}`}
                  style={{ color: active ? "#f0f0f0" : "#606060" }}
                >
                  <Icon className="w-3.5 h-3.5 flex-shrink-0" style={{ color: active ? "#3b82f6" : "#505050" }} />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Bottom */}
      <div className="px-3 pb-4 pt-2 space-y-1" style={{ borderTop: "1px solid #2d2d2d" }}>
        {plan === "free" && (
          <a
            href="/app/settings/billing"
            className="flex items-center justify-center gap-1.5 w-full h-8 rounded-lg text-[12px] font-medium text-white mb-2 transition-opacity hover:opacity-90"
            style={{ background: "#3b82f6" }}
          >
            Upgrade Plan
          </a>
        )}
        {/* ⌘K hint */}
        <div
          className="flex items-center justify-between px-2.5 py-1.5 rounded-lg mb-1"
          style={{ background: "#1e1e1e" }}
        >
          <span className="text-[11px]" style={{ color: "#404040" }}>Search</span>
          <div className="flex gap-0.5">
            <kbd className="text-[9px] px-1.5 py-0.5 rounded font-mono" style={{ background: "#282828", color: "#505050" }}>⌘</kbd>
            <kbd className="text-[9px] px-1.5 py-0.5 rounded font-mono" style={{ background: "#282828", color: "#505050" }}>K</kbd>
          </div>
        </div>

        <a
          href="https://docs.lexio.dev"
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] transition-colors hover:bg-[#222222]"
          style={{ color: "#505050" }}
        >
          <ExternalLink className="w-3 h-3" />
          Documentation
        </a>

        <DropdownMenu>
          <DropdownMenuTrigger>
            <button className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg transition-colors hover:bg-[#222222]">
              <Avatar className="w-6 h-6">
                <AvatarFallback className="text-[9px] font-semibold" style={{ background: "rgba(59,130,246,0.12)", color: "#3b82f6" }}>
                  {userInitials}
                </AvatarFallback>
              </Avatar>
              <span className="text-[11px] truncate flex-1 text-left" style={{ color: "#606060" }}>{userEmail}</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-[200px]" style={{ background: "#222222", borderColor: "#2d2d2d" }}>
            <DropdownMenuItem className="text-[12px] cursor-pointer" style={{ color: "#e0e0e0" }}>
              Profile
            </DropdownMenuItem>
            <DropdownMenuSeparator style={{ background: "#2d2d2d" }} />
            <DropdownMenuItem
              onClick={handleSignOut}
              className="text-[12px] cursor-pointer"
              style={{ color: "#cc4b4b" }}
            >
              <LogOut className="w-3.5 h-3.5 mr-2" />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  );
}
