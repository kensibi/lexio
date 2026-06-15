"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard, FileText, Columns2, BarChart2,
  Key, Webhook, Users, CreditCard,
  LogOut, ChevronDown, ShieldCheck, BookOpen, X,
} from "lucide-react";
import { LexioLogo } from "./LexioLogo";
import { createClient } from "@/lib/supabase";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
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
  { href: "/app/docs",      label: "SDK Docs",  icon: BookOpen },
];

const settingsNav: NavItem[] = [
  { href: "/app/settings/api-keys",      label: "API Keys",      icon: Key },
  { href: "/app/settings/provider-keys", label: "Provider Keys", icon: ShieldCheck },
  { href: "/app/settings/webhooks",      label: "Webhooks",      icon: Webhook },
  { href: "/app/settings/team",          label: "Team",          icon: Users },
  { href: "/app/settings/billing",       label: "Billing",       icon: CreditCard },
];

const planColors: Record<Plan, { bg: string; text: string; border: string }> = {
  free:       { bg: "rgba(67,70,86,0.1)", text: "#c4c5d9", border: "rgba(67,70,86,0.2)" },
  pro:        { bg: "rgba(184,195,255,0.1)", text: "#b8c3ff", border: "rgba(184,195,255,0.2)" },
  team:       { bg: "rgba(208,188,255,0.1)", text: "#d0bcff", border: "rgba(208,188,255,0.2)" },
  enterprise: { bg: "rgba(221,225,255,0.1)", text: "#dde1ff", border: "rgba(221,225,255,0.2)" },
};

interface SidebarProps {
  orgName: string;
  plan: Plan;
  userEmail: string;
  userInitials: string;
  isOpen?: boolean;
  onClose?: () => void;
}

export function Sidebar({ orgName, plan, userEmail, userInitials, isOpen = false, onClose }: SidebarProps) {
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
      className={`fixed inset-y-0 left-0 flex flex-col w-[240px] z-50 border-r bg-sidebar border-sidebar-border transition-transform duration-300 ease-in-out md:translate-x-0 ${isOpen ? "translate-x-0" : "-translate-x-full"}`}
    >
      {/* Logo */}
      <div className="h-14 flex items-center justify-between px-6 border-b border-sidebar-border/50">
        <LexioLogo size="md" />
        <button
          onClick={onClose}
          className="md:hidden p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-sidebar-accent"
          aria-label="Close menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Org switcher */}
      <div className="px-4 py-4 border-b border-sidebar-border/30">
        <button
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all duration-200 hover:bg-sidebar-accent group border border-transparent hover:border-sidebar-border"
        >
          <div
            className="w-7 h-7 rounded-md flex items-center justify-center flex-shrink-0 text-[11px] font-bold shadow-sm"
            style={{ background: pc.bg, color: pc.text, border: `1px solid ${pc.border}` }}
          >
            {orgName.charAt(0).toUpperCase()}
          </div>
          <span className="text-[13px] font-semibold truncate flex-1 text-left text-foreground/90">
            {orgName}
          </span>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <span
              className="text-[10px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider bg-layer-high/40 text-muted-foreground"
            >
              {plan}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground/50 group-hover:text-primary" />
          </div>
        </button>
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-6">
        {/* Main */}
        <div>
          <p className="text-[10px] font-bold px-3 mb-2 tracking-[0.1em] uppercase text-muted-foreground/60">
            Platform
          </p>
          <ul className="space-y-1">
            {mainNav.map(item => {
              const active = isActive(item.href);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onClose}
                    className={`nav-item flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium group ${
                      active
                        ? "bg-primary/10 text-primary border border-primary/20"
                        : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-foreground border border-transparent"
                    }`}
                  >
                    <Icon className={`w-4 h-4 flex-shrink-0 transition-colors ${active ? "text-primary" : "text-muted-foreground group-hover:text-foreground"}`} />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Settings */}
        <div>
          <p className="text-[10px] font-bold px-3 mb-2 tracking-[0.1em] uppercase text-muted-foreground/60">
            Settings & Workspace
          </p>
          <ul className="space-y-1">
            {settingsNav.map(item => {
              const active = isActive(item.href);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onClose}
                    className={`nav-item flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium group ${
                      active
                        ? "bg-primary/10 text-primary border border-primary/20"
                        : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-foreground border border-transparent"
                    }`}
                  >
                    <Icon className={`w-4 h-4 flex-shrink-0 transition-colors ${active ? "text-primary" : "text-muted-foreground group-hover:text-foreground"}`} />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </nav>

      {/* Bottom */}
      <div className="px-3 pb-6 pt-3 space-y-2 border-t border-sidebar-border/30">
        <div
          className="flex items-center justify-between px-3 py-2 rounded-lg bg-layer-lowest/50 border border-sidebar-border/30 group cursor-default"
        >
          <span className="text-[11px] font-medium text-muted-foreground/80 group-hover:text-foreground">Command Menu</span>
          <div className="flex gap-1">
            <kbd className="text-[9px] px-1.5 py-0.5 rounded font-mono bg-layer-highest border border-sidebar-border/50 text-muted-foreground">⌘</kbd>
            <kbd className="text-[9px] px-1.5 py-0.5 rounded font-mono bg-layer-highest border border-sidebar-border/50 text-muted-foreground">K</kbd>
          </div>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger render={
            <button className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all hover:bg-sidebar-accent group">
              <Avatar className="w-8 h-8 border border-sidebar-border/50">
                <AvatarFallback className="text-[10px] font-bold shadow-inner" style={{ background: pc.bg, color: pc.text }}>
                  {userInitials}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1 text-left min-w-0">
                <p className="text-[12px] font-semibold text-foreground/90 truncate">Account</p>
                <p className="text-[10px] text-muted-foreground truncate">{userEmail}</p>
              </div>
            </button>
          } />
          <DropdownMenuContent side="right" align="end" className="w-[220px] bg-popover border-border/50 backdrop-blur-xl shadow-2xl">
            <DropdownMenuItem className="text-[13px] font-medium cursor-pointer py-2 px-3 focus:bg-sidebar-accent">
              Account Settings
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-border/20" />
            <DropdownMenuItem
              onClick={handleSignOut}
              className="text-[13px] font-medium cursor-pointer py-2 px-3 text-destructive focus:bg-destructive/10"
            >
              <LogOut className="w-4 h-4 mr-2.5" />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  );
}
