"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LexioLogo } from "@/components/layout/LexioLogo";

export default function ProvisioningPage() {
  const router = useRouter();
  const [elapsed, setElapsed] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const start = Date.now();
    const MAX_MS = 15_000;

    const interval = setInterval(async () => {
      const ms = Date.now() - start;
      setElapsed(Math.round(ms / 1000));
      if (ms > MAX_MS) {
        clearInterval(interval);
        setFailed(true);
        return;
      }
      // TODO: poll validate-request edge function
      // const ok = await checkOrgReady();
      // if (ok) { clearInterval(interval); router.replace("/app/dashboard"); }
    }, 1500);

    return () => clearInterval(interval);
  }, [router]);

  return (
    <div className="auth-bg flex flex-col items-center justify-center min-h-screen">
      <LexioLogo size="lg" />
      <div className="mt-10 text-center">
        {failed ? (
          <>
            <p className="text-white text-[14px] mb-2">Workspace provisioning timed out.</p>
            <p className="text-[#6b7280] text-[12px] mb-4">
              Please contact{" "}
              <a href="mailto:support@lexio.dev" className="text-[#8b5cf6] hover:underline">support@lexio.dev</a>
            </p>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 text-white text-[14px] mb-2">
              <span className="w-2 h-2 rounded-full bg-[#8b5cf6] pulse-dot" />
              Provisioning your workspace…
            </div>
            <p className="text-[#6b7280] text-[12px]">{elapsed}s elapsed</p>
          </>
        )}
      </div>
    </div>
  );
}
