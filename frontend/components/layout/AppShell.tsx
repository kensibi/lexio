"use client";

import { useState } from "react";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

interface AppShellProps {
  userEmail: string;
  userInitials: string;
  children: React.ReactNode;
}

export function AppShell({ userEmail, userInitials, children }: AppShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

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
        userEmail={userEmail}
        userInitials={userInitials}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <div className="flex-1 md:ml-[224px] flex flex-col overflow-hidden min-w-0">
        <TopBar
          userInitials={userInitials}
          userEmail={userEmail}
          onMenuToggle={() => setSidebarOpen(prev => !prev)}
        />
        <main className="flex-1 overflow-y-auto" style={{ background: "var(--app-shell-bg)" }}>
          {children}
        </main>
      </div>
    </>
  );
}
