import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase-server";
import { Sidebar } from "@/components/layout/Sidebar";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { OnboardingWizard } from "@/components/layout/OnboardingWizard";
import type { Plan } from "@/types";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const email = user.email ?? "";
  const initials = email.slice(0, 2).toUpperCase();

  // TODO: fetch real org data via api schema view
  const orgName = email.split("@")[1]?.split(".")[0] ?? "My Org";
  const plan: Plan = "free";

  return (
    <div className="flex h-screen bg-[#1c1c1c] overflow-hidden">
      <Sidebar
        orgName={orgName}
        plan={plan}
        userEmail={email}
        userInitials={initials}
      />
      <main className="flex-1 ml-[240px] overflow-y-auto">
        {children}
      </main>
      <CommandPalette />
      <OnboardingWizard />
    </div>
  );
}
