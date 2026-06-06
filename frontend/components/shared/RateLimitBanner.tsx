"use client";

import { useState } from "react";
import { X, AlertTriangle, XCircle } from "lucide-react";
import Link from "next/link";

interface RateLimitBannerProps {
  type: "warning" | "error";
  message: string;
  upgradeText?: string;
  dismissable?: boolean;
}

export function RateLimitBanner({ type, message, upgradeText, dismissable = true }: RateLimitBannerProps) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  const isError = type === "error";

  return (
    <div
      className={`flex items-center gap-3 px-4 py-2.5 text-[12px] ${
        isError
          ? "bg-red-50 border-b border-red-200 text-[#cc4b4b]"
          : "bg-amber-50 border-b border-amber-200 text-[#92400e]"
      }`}
    >
      {isError
        ? <XCircle className="w-4 h-4 flex-shrink-0" />
        : <AlertTriangle className="w-4 h-4 flex-shrink-0" />
      }
      <span className="flex-1">{message}</span>
      {upgradeText && (
        <Link
          href="/app/settings/billing"
          className={`font-medium underline ${isError ? "text-[#cc4b4b]" : "text-[#92400e]"}`}
        >
          {upgradeText}
        </Link>
      )}
      {dismissable && (
        <button onClick={() => setDismissed(true)} className="ml-2 opacity-60 hover:opacity-100">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
