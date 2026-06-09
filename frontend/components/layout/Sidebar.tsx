"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard, FileText, Columns2, BarChart2,
  Key, Webhook, Users, CreditCard, ExternalLink,
  ChevronDown, LogOut, Settings
} from "lucide-react";
import { LexioLogo } from "./LexioLogo";
import { createClient } from "@/lib/supabase";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import type { Plan } from "@/types";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const mainNav: NavItem[] = [
  { href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/app/prompts",   label: "Prompts",   icon: FileText },
  { href: "/app/compare",   label: "Compare",   icon: Columns2 },
  { href: "/app/usage",     label: "Usage",     icon: BarChart2 },
];

const settingsNav: NavItem[] = [
  { href: "/app/settings/api-keys", label: "API Keys", icon: Key },
  { href: "/app/settings/webhooks", label: "Webhooks",  icon: Webhook },
  { href: "/app/settings/team",     label: "Team",      icon: Users },
  { href: "/app/settings/billing",  label: "Billing",   icon: CreditCard },
];

const planColors: Record<Plan, string> = {
  free:       "bg-[#374151] text-[#9ca3af]",
  pro:        "bg-[#1a3a2e] text-[#3ecf8e]",
  team:       "bg-[#1a2a3a] text-[#60a5fa]",
  enterprise: "bg-[#2d1a3a] text-[#a78bfa]",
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

  return (
    <aside
      className="fixed inset-y-0 left-0 flex flex-col w-[240px] z-50"
      style={{ background: "#1c1c1c" }}
    >
      {/* Logo */}
      <div className="h-14 flex items-center px-4 border-b border-[#2a2a2a]">
        <LexioLogo size="md" />
      </div>

      {/* Org context */}
      <div className="px-3 py-3 border-b border-[#2a2a2a]">
        <button className="w-full flex items-center justify-between px-2 py-1.5 rounded hover:bg-[#2a2a2a] transition-colors group">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-5 h-5 rounded bg-[#3ecf8e]/20 flex items-center justify-center flex-shrink-0">
              <span className="text-[9px] font-bold text-[#3ecf8e]">
                {orgName.charAt(0).toUpperCase()}
              </span>
            </div>
            <span className="text-[12px] font-medium text-[#e4e4e7] truncate">{orgName}</span>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <Badge className={`text-[10px] px-1.5 py-0 h-4 rounded font-medium border-0 ${planColors[plan]}`}>
              {plan.charAt(0).toUpperCase() + plan.slice(1)}
            </Badge>
            <ChevronDown className="w-3 h-3 text-[#6b7280]" />
          </div>
        </button>
      </div>

      {/* Main nav */}
      <nav className="flex-1 overflow-y-auto py-3">
        <ul className="space-y-0.5 px-2">
          {mainNav.map(item => {
            const active = isActive(item.href);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={`flex items-center gap-2.5 px-2 py-1.5 rounded-[4px] text-[13px] transition-colors nav-item ${
                    active
                      ? "nav-active text-white"
                      : "text-[#a1a1aa] hover:bg-[#2a2a2a] hover:text-[#e4e4e7]"
                  }`}
                >
                  <Icon className="w-4 h-4 flex-shrink-0" />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="mt-5 px-4 mb-2">
          <span className="text-[10px] font-semibold text-[#4b5563] uppercase tracking-wider">Settings</span>
        </div>
        <ul className="space-y-0.5 px-2">
          {settingsNav.map(item => {
            const active = isActive(item.href);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={`flex items-center gap-2.5 px-2 py-1.5 rounded-[4px] text-[13px] transition-colors nav-item ${
                    active
                      ? "nav-active text-white"
                      : "text-[#a1a1aa] hover:bg-[#2a2a2a] hover:text-[#e4e4e7]"
                  }`}
                >
                  <Icon className="w-4 h-4 flex-shrink-0" />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Bottom */}
      <div className="border-t border-[#2a2a2a] p-3 space-y-1">
        <div className="flex items-center justify-between px-2 py-1.5 rounded" style={{ background: "#1e1e1e" }}>
          <span className="text-[11px]" style={{ color: "#3f3f3f" }}>Search & navigate</span>
          <div className="flex gap-1">
            <kbd className="text-[9px] px-1.5 py-0.5 rounded font-mono" style={{ background: "#2a2a2a", color: "#52525b" }}>⌘</kbd>
            <kbd className="text-[9px] px-1.5 py-0.5 rounded font-mono" style={{ background: "#2a2a2a", color: "#52525b" }}>K</kbd>
          </div>
        </div>

        <a
          href="https://docs.lexio.dev"
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-2 px-2 py-1.5 rounded text-[12px] text-[#6b7280] hover:text-[#a1a1aa] hover:bg-[#2a2a2a] transition-colors"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Documentation
        </a>

        <DropdownMenu>
          <DropdownMenuTrigger>
            <button className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-[#2a2a2a] transition-colors">
              <Avatar className="w-6 h-6">
                <AvatarFallback className="text-[10px] bg-[#3ecf8e]/20 text-[#3ecf8e]">
                  {userInitials}
                </AvatarFallback>
              </Avatar>
              <span className="text-[12px] text-[#a1a1aa] truncate flex-1 text-left">{userEmail}</span>
              <Settings className="w-3.5 h-3.5 text-[#4b5563] flex-shrink-0" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="start"
            className="w-[200px] bg-[#1c1c1c] border-[#2a2a2a] text-[#e4e4e7]"
          >
            <DropdownMenuItem className="text-[12px] hover:bg-[#2a2a2a] cursor-pointer">
              Profile
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-[#2a2a2a]" />
            <DropdownMenuItem
              onClick={handleSignOut}
              className="text-[12px] text-red-400 hover:bg-[#2a2a2a] hover:text-red-300 cursor-pointer"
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
