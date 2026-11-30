import { fmtCount, fmtMs, fmtPercent } from "./format";

export interface BreakdownRow {
  key: string;
  name: string;
  detail?: string | null;
  requests: number;
  failed: number;
  p95?: number | null;
}

interface Props {
  title: string;
  nameHeader: string;
  rows: BreakdownRow[];
  showP95?: boolean;
  emptyText: string;
}

/** A ranked table: requests, failures and failure rate per key, prompt, route or SDK version. */
export function BreakdownTable({ title, nameHeader, rows, showP95, emptyText }: Props) {
  return (
    <section className="rounded-[10px] border p-5" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
      <h2 className="text-[14px] font-semibold text-foreground">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-4 text-[13px]" style={{ color: "var(--text-soft)" }}>{emptyText}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr style={{ color: "var(--text-soft)" }}>
                <th className="py-1.5 pr-3 font-medium">{nameHeader}</th>
                <th className="py-1.5 pr-3 text-right font-medium">Requests</th>
                <th className="py-1.5 pr-3 text-right font-medium">Failed</th>
                <th className="py-1.5 text-right font-medium">Failure rate</th>
                {showP95 && <th className="py-1.5 pl-3 text-right font-medium">Slowest 5%</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t" style={{ borderColor: "var(--panel-border)" }}>
                  <td className="max-w-[220px] truncate py-1.5 pr-3 text-foreground" title={r.name}>
                    {r.name}
                    {r.detail && <span className="ml-2 font-mono" style={{ color: "var(--text-subtle)" }}>{r.detail}</span>}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-foreground">{fmtCount(r.requests)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-foreground">{fmtCount(r.failed)}</td>
                  <td className="py-1.5 text-right tabular-nums text-foreground">{fmtPercent(r.requests ? r.failed / r.requests : null)}</td>
                  {showP95 && <td className="py-1.5 pl-3 text-right tabular-nums text-foreground">{fmtMs(r.p95 ?? null)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
