"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  FileText, Columns2, BarChart2, Braces, FlaskConical,
  Key, Users, CreditCard,
  LogOut, ShieldCheck, BookOpen, X, History, Wrench,
} from "lucide-react";
import { LexioLogo } from "./LexioLogo";
import { createClient } from "@/lib/supabase";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { ThemeSwitcher } from "@/components/theme/ThemeSwitcher";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  badge?: string;
}

const registryNav: NavItem[] = [
  { href: "/app/prompts", label: "Prompts", icon: FileText, badge: "6" },
  { href: "/app/docs", label: "Snippets", icon: BookOpen },
  { href: "/app/settings/api-keys", label: "Tools", icon: Wrench },
  { href: "/app/docs", label: "Structured Outputs", icon: Braces },
];

const qualityNav: NavItem[] = [
  { href: "/app/compare", label: "Evaluations", icon: FlaskConical },
  { href: "/app/compare", label: "A/B Tests", icon: Columns2 },
];

const insightsNav: NavItem[] = [
  { href: "/app/usage", label: "Analytics", icon: BarChart2 },
  { href: "/app/dashboard", label: "Audit Log", icon: History },
];

const workspaceNav: NavItem[] = [
  { href: "/app/settings/api-keys",      label: "API Keys",      icon: Key },
  { href: "/app/settings/provider-keys", label: "Provider Keys", icon: ShieldCheck },
  { href: "/app/settings/team",          label: "Team",          icon: Users },
  { href: "/app/settings/billing",       label: "Billing",       icon: CreditCard },
];

interface SidebarProps {
  userEmail: string;
  userInitials: string;
  isOpen?: boolean;
  onClose?: () => void;
}

export function Sidebar({ userEmail, userInitials, isOpen = false, onClose }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const supabase = createClient();

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.push("/login");
  }

  function isActive(item: NavItem) {
    if (item.label === "Analytics") return pathname.startsWith("/app/usage");
    if (item.label === "Evaluations" || item.label === "A/B Tests") return pathname.startsWith("/app/compare");
    if (item.label === "Prompts") return pathname.startsWith("/app/prompts");
    if (item.href === "/app/dashboard") return pathname === item.href;
    return pathname.startsWith(item.href);
  }

  return (
    <aside
      className={`fixed inset-y-0 left-0 flex flex-col w-[224px] z-50 border-r bg-sidebar border-sidebar-border transition-transform duration-300 ease-in-out md:translate-x-0 ${isOpen ? "translate-x-0" : "-translate-x-full"}`}
    >
      {/* Logo */}
      <div className="h-[54px] flex items-center justify-between px-[18px] border-b border-sidebar-border">
        <LexioLogo size="md" />
        <button
          onClick={onClose}
          className="md:hidden p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-sidebar-accent"
          aria-label="Close menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-6">
        {[
          { label: "Registry", items: registryNav },
          { label: "Quality", items: qualityNav },
          { label: "Insights", items: insightsNav },
          { label: "Workspace", items: workspaceNav },
        ].map(group => (
          <div key={group.label}>
            <p className="text-[9px] font-bold px-3 mb-2 tracking-[0.12em] uppercase" style={{ color: "var(--text-subtle)" }}>
              {group.label}
            </p>
            <ul className="space-y-1">
              {group.items.map(item => {
              const active = isActive(item);
              const Icon = item.icon;
              return (
                <li key={item.label}>
                  <Link
                    href={item.href}
                    onClick={onClose}
                    className={`nav-item flex items-center gap-3 px-3 py-2 rounded-[7px] text-[12px] font-medium group border ${
                      active
                        ? "bg-primary/10 text-foreground border-primary/10"
                        : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-foreground border-transparent"
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 flex-shrink-0 transition-colors ${active ? "text-primary" : "text-muted-foreground group-hover:text-foreground"}`} />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.badge && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[9px] font-mono"
                        style={{
                          background: active ? "rgba(0,212,168,0.12)" : "var(--layer-high)",
                          color: active ? "#00d4a8" : "var(--text-subtle)",
                        }}
                      >
                        {item.badge}
                      </span>
                    )}
                  </Link>
                </li>
              );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Bottom */}
      <div className="px-3 pb-5 pt-3 space-y-2 border-t border-sidebar-border">
        <div
          className="flex items-center justify-between px-3 py-2 rounded-[7px] bg-layer-lowest/50 border border-sidebar-border group cursor-default"
        >
          <span className="text-[11px] font-medium text-muted-foreground/80 group-hover:text-foreground">Command Menu</span>
          <div className="flex gap-1">
            <kbd className="text-[9px] px-1.5 py-0.5 rounded font-mono bg-layer-highest border border-sidebar-border text-muted-foreground">⌘</kbd>
            <kbd className="text-[9px] px-1.5 py-0.5 rounded font-mono bg-layer-highest border border-sidebar-border text-muted-foreground">K</kbd>
          </div>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger render={
            <button className="w-full flex items-center gap-3 px-3 py-2.5 rounded-[8px] transition-all hover:bg-sidebar-accent group">
              <Avatar className="w-8 h-8 border border-sidebar-border/50">
                <AvatarFallback className="text-[10px] font-bold shadow-inner" style={{ background: "rgba(0,212,168,0.1)", color: "#00d4a8" }}>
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
            <ThemeSwitcher />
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
