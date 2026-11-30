"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { UsageSeriesPoint } from "@/types";
import { fmtBucket, fmtBucketLong, fmtCount } from "./format";

interface Props {
  series: UsageSeriesPoint[];
  bucket: "hour" | "day";
  /** true while a refetch is in flight: keep the frame, dim it */
  refreshing?: boolean;
}

function ChartTooltip({ active, payload, bucket }: { active?: boolean; payload?: { payload: UsageSeriesPoint }[]; bucket: "hour" | "day" }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-[8px] border px-3 py-2 text-[12px] shadow-lg" style={{ background: "var(--popover)", borderColor: "var(--panel-border)" }}>
      <p className="mb-1.5" style={{ color: "var(--text-soft)" }}>{fmtBucketLong(p.t, bucket)}</p>
      <p className="flex items-center gap-2 text-foreground">
        <span className="inline-block h-[3px] w-3 rounded-full" style={{ background: "var(--usage-ok)" }} />
        <span className="font-semibold">{p.succeeded.toLocaleString()}</span>
        <span style={{ color: "var(--text-soft)" }}>succeeded</span>
      </p>
      <p className="flex items-center gap-2 text-foreground">
        <span className="inline-block h-[3px] w-3 rounded-full" style={{ background: "var(--usage-bad)" }} />
        <span className="font-semibold">{p.failed.toLocaleString()}</span>
        <span style={{ color: "var(--text-soft)" }}>failed</span>
      </p>
    </div>
  );
}

export function UsageChart({ series, bucket, refreshing }: Props) {
  const [asTable, setAsTable] = useState(false);
  const empty = series.every((p) => p.succeeded + p.failed === 0);

  return (
    <section className="rounded-[10px] border p-5" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-foreground">Requests over time</h2>
          <p className="mt-0.5 text-[12px]" style={{ color: "var(--text-soft)" }}>
            {bucket === "hour" ? "Per hour, in your local time" : "Per day (UTC days)"}
          </p>
        </div>
        <div className="flex items-center gap-4">
          <ul className="flex items-center gap-4 text-[12px]" style={{ color: "var(--text-soft)" }} aria-label="Legend">
            <li className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-[2px]" style={{ background: "var(--usage-ok)" }} />Succeeded</li>
            <li className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-[2px]" style={{ background: "var(--usage-bad)" }} />Failed</li>
          </ul>
          <button
            type="button"
            onClick={() => setAsTable((v) => !v)}
            className="rounded-[6px] border px-2.5 py-1 text-[12px] font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            style={{ borderColor: "var(--panel-border)" }}
            aria-pressed={asTable}
          >
            {asTable ? "Show chart" : "Show table"}
          </button>
        </div>
      </div>

      <div className="transition-opacity" style={{ opacity: refreshing ? 0.5 : 1 }}>
        {empty ? (
          <p className="py-16 text-center text-[13px]" style={{ color: "var(--text-soft)" }}>
            No requests in this period.
          </p>
        ) : asTable ? (
          <div className="max-h-[300px] overflow-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr style={{ color: "var(--text-soft)" }}>
                  <th className="py-1.5 pr-4 font-medium">{bucket === "hour" ? "Hour" : "Day"}</th>
                  <th className="py-1.5 pr-4 text-right font-medium">Succeeded</th>
                  <th className="py-1.5 text-right font-medium">Failed</th>
                </tr>
              </thead>
              <tbody>
                {series.map((p) => (
                  <tr key={p.t} className="border-t" style={{ borderColor: "var(--panel-border)" }}>
                    <td className="py-1.5 pr-4 text-foreground">{fmtBucketLong(p.t, bucket)}</td>
                    <td className="py-1.5 pr-4 text-right tabular-nums text-foreground">{p.succeeded.toLocaleString()}</td>
                    <td className="py-1.5 text-right tabular-nums text-foreground">{p.failed.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div role="img" aria-label="Stacked column chart of succeeded and failed requests over time. Use Show table for the values." className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series} margin={{ top: 4, right: 4, bottom: 0, left: -12 }}>
                <CartesianGrid vertical={false} stroke="var(--panel-border)" strokeWidth={1} />
                <XAxis
                  dataKey="t"
                  tickFormatter={(t: string) => fmtBucket(t, bucket)}
                  tickLine={false}
                  axisLine={{ stroke: "var(--panel-border)" }}
                  tick={{ fill: "var(--text-soft)", fontSize: 11 }}
                  minTickGap={24}
                />
                <YAxis
                  allowDecimals={false}
                  tickFormatter={(v: number) => fmtCount(v)}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "var(--text-soft)", fontSize: 11 }}
                  width={48}
                />
                <Tooltip cursor={{ fill: "var(--accent)", opacity: 0.5 }} content={<ChartTooltip bucket={bucket} />} />
                <Bar dataKey="succeeded" stackId="r" fill="var(--usage-ok)" stroke="var(--layer-base)" strokeWidth={2} maxBarSize={24} isAnimationActive={false} />
                <Bar dataKey="failed" stackId="r" fill="var(--usage-bad)" stroke="var(--layer-base)" strokeWidth={2} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </section>
  );
}
