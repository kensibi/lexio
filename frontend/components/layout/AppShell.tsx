"use client";

import { useState, useEffect } from "react";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import type { Plan } from "@/types";

interface AppShellProps {
  orgName: string;
  plan: Plan;
  userEmail: string;
  userInitials: string;
  children: React.ReactNode;
}

export function AppShell({ orgName, plan, userEmail, userInitials, children }: AppShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Close sidebar on route change on mobile
  useEffect(() => {
    setSidebarOpen(false);
  }, []);

  return (
    <>
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <Sidebar
        orgName={orgName}
        plan={plan}
        userEmail={userEmail}
        userInitials={userInitials}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <div className="flex-1 md:ml-[240px] flex flex-col overflow-hidden min-w-0">
        <TopBar
          userInitials={userInitials}
          userEmail={userEmail}
          onMenuToggle={() => setSidebarOpen(prev => !prev)}
        />
        <main className="flex-1 overflow-y-auto" style={{ background: "#08090f" }}>
          {children}
        </main>
      </div>
    </>
  );
}
