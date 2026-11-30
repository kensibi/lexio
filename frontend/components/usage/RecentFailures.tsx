"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import type { UsageFailure } from "@/types";
import { fmtDateTime, labelOfStatus, utcTitle } from "./format";

function CopyId({ id }: { id: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      title="Copy request ID"
      aria-label={`Copy request ID ${id}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(id);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard unavailable: the ID is still visible and selectable */
        }
      }}
      className="inline-flex items-center gap-1.5 rounded-[5px] px-1.5 py-0.5 font-mono text-[11px] transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
      style={{ color: "var(--text-soft)" }}
    >
      {id.slice(0, 8)}
      {done ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
    </button>
  );
}

/** The latest failed calls, with the request ID to quote when tracing one (GET /sdk/trace/{id}). */
export function RecentFailures({ rows }: { rows: UsageFailure[] }) {
  return (
    <section className="rounded-[10px] border p-5" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
      <h2 className="text-[14px] font-semibold text-foreground">Recent failures</h2>
      <p className="mt-0.5 text-[12px]" style={{ color: "var(--text-soft)" }}>
        Quote a request ID to trace a call end to end.
      </p>
      {rows.length === 0 ? (
        <p className="mt-4 text-[13px]" style={{ color: "var(--text-soft)" }}>No failed requests in this period.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr style={{ color: "var(--text-soft)" }}>
                <th className="py-1.5 pr-3 font-medium">Time</th>
                <th className="py-1.5 pr-3 font-medium">Request</th>
                <th className="py-1.5 pr-3 font-medium">Result</th>
                <th className="py-1.5 pr-3 font-medium">Key</th>
                <th className="py-1.5 pr-3 font-medium">Prompt</th>
                <th className="py-1.5 font-medium">Request ID</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={`${f.request_id}-${f.created_at}`} className="border-t" style={{ borderColor: "var(--panel-border)" }}>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-foreground" title={utcTitle(f.created_at)}>{fmtDateTime(f.created_at)}</td>
                  <td className="whitespace-nowrap py-1.5 pr-3 font-mono text-foreground">{f.method} {f.route}</td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-foreground">
                    <span className="font-mono">{f.status}</span> {labelOfStatus(f.status)}
                    {f.error_code && <span className="ml-2 font-mono" style={{ color: "var(--text-subtle)" }}>{f.error_code}</span>}
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-foreground">{f.key_name ?? "–"}</td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-foreground">{f.prompt_slug ?? "–"}</td>
                  <td className="py-1.5"><CopyId id={f.request_id} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
