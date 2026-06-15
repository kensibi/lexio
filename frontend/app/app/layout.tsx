import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase-server";
import { AppShell } from "@/components/layout/AppShell";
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
      <AppShell orgName={orgName} plan={plan} userEmail={email} userInitials={initials}>
        {children}
      </AppShell>
      <CommandPalette />
      <OnboardingWizard />
    </div>
  );
}
