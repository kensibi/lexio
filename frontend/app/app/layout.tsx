import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase-server";
import { Sidebar } from "@/components/layout/Sidebar";
import { TopBar } from "@/components/layout/TopBar";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { OnboardingWizard } from "@/components/layout/OnboardingWizard";
import type { Plan } from "@/types";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const email = user.email ?? "";
  const initials = email.slice(0, 2).toUpperCase();
  const orgName = email.split("@")[1]?.split(".")[0] ?? "My Org";
  const plan: Plan = "free";

  return (
    <div className="flex h-screen overflow-hidden" style={{ background: "#141414" }}>
      <Sidebar orgName={orgName} plan={plan} userEmail={email} userInitials={initials} />
      <div className="flex-1 ml-[240px] flex flex-col overflow-hidden">
        <TopBar userInitials={initials} userEmail={email} />
        <main className="flex-1 overflow-y-auto" style={{ background: "#141414" }}>
          {children}
        </main>
      </div>
      <CommandPalette />
      <OnboardingWizard />
    </div>
  );
}
