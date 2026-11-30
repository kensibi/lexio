import { CircleCheck, TriangleAlert } from "lucide-react";
import type { UsageTotals } from "@/types";
import { FAILURE_CLASSES, fmtCount, share } from "./format";

/** Why requests failed: one row per cause, each with its count and a bar scaled to all failures. */
export function FailureBreakdown({ totals }: { totals: UsageTotals }) {
  return (
    <section className="rounded-[10px] border p-5" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
      <h2 className="text-[14px] font-semibold text-foreground">Why requests failed</h2>
      {totals.failed === 0 ? (
        <p className="mt-4 flex items-center gap-2 text-[13px]" style={{ color: "var(--text-soft)" }}>
          <CircleCheck className="h-4 w-4 shrink-0" style={{ color: "var(--usage-ok)" }} aria-hidden />
          No failed requests in this period.
        </p>
      ) : (
        <ul className="mt-4 space-y-4">
          {FAILURE_CLASSES.map(({ id, label, hint }) => {
            const n = totals.failed_by[id];
            return (
              <li key={id}>
                <div className="flex items-baseline justify-between gap-3 text-[13px]">
                  <span className="flex items-center gap-1.5 text-foreground">
                    {id === "server" && <TriangleAlert className="h-3.5 w-3.5" style={{ color: "var(--usage-bad)" }} aria-hidden />}
                    {label}
                  </span>
                  <span className="tabular-nums text-foreground">{fmtCount(n)}</span>
                </div>
                <div className="mt-1.5 h-2 rounded-full" style={{ background: "var(--layer-high)" }}>
                  <div className="h-2 rounded-full" style={{ width: `${share(n, totals.failed)}%`, background: "var(--usage-bad)" }} />
                </div>
                <p className="mt-1 text-[12px]" style={{ color: "var(--text-soft)" }}>{hint}</p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
