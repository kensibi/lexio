"use client";

import { useState } from "react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Legend
} from "recharts";
import type { DailyUsage } from "@/types";

const MOCK_DATA: DailyUsage[] = Array.from({ length: 30 }, (_, i) => {
  const d = new Date();
  d.setDate(d.getDate() - (29 - i));
  return {
    date: d.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    input_tokens:  Math.floor(Math.random() * 800_000 + 200_000),
    output_tokens: Math.floor(Math.random() * 300_000 + 50_000),
    cost_usd:      parseFloat((Math.random() * 5 + 0.5).toFixed(2)),
  };
});

function fmtK(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return `${n}`;
}

const CustomTooltip = ({ active, payload, label }: { active?: boolean; payload?: Array<{ dataKey: string; name: string; color: string; value: number }>; label?: string }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-white border border-[#e5e7eb] rounded shadow-sm px-3 py-2">
      <p className="text-[11px] font-medium text-[#374151] mb-1">{label}</p>
      {payload.map((p: { dataKey: string; name: string; color: string; value: number }) => (
        <div key={p.dataKey} className="flex items-center gap-2 text-[11px]">
          <span className="w-2 h-2 rounded-full" style={{ background: p.color }} />
          <span className="text-[#6b7280]">{p.name}:</span>
          <span className="font-medium text-[#0f172a]">{fmtK(p.value)}</span>
        </div>
      ))}
    </div>
  );
};

export function UsageChart() {
  const [view, setView] = useState<"daily" | "weekly">("daily");

  const data = view === "daily" ? MOCK_DATA : MOCK_DATA.filter((_, i) => i % 7 === 0);

  return (
    <div className="card-base p-5">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-[13px] font-semibold text-[#0f172a]">Token Usage</h3>
          <p className="text-[11px] text-[#6b7280]">Past 30 days</p>
        </div>
        <div className="flex rounded border border-[#e5e7eb] overflow-hidden">
          {(["daily", "weekly"] as const).map(v => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={`px-3 py-1 text-[11px] transition-colors ${
                view === v
                  ? "bg-[#3b82f6] text-white"
                  : "bg-white text-[#6b7280] hover:bg-[#f8f9fa]"
              }`}
            >
              {v.charAt(0).toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>
      </div>
      <ResponsiveContainer width="100%" height={200}>
        <LineChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
          <XAxis
            dataKey="date"
            tick={{ fontSize: 10, fill: "#9ca3af" }}
            tickLine={false}
            axisLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            tickFormatter={fmtK}
            tick={{ fontSize: 10, fill: "#9ca3af" }}
            tickLine={false}
            axisLine={false}
            width={40}
          />
          <Tooltip content={<CustomTooltip />} />
          <Legend
            iconType="circle"
            iconSize={6}
            wrapperStyle={{ fontSize: 11, color: "#6b7280" }}
          />
          <Line
            type="monotone"
            dataKey="input_tokens"
            name="Input"
            stroke="#3b82f6"
            strokeWidth={1.5}
            dot={false}
            activeDot={{ r: 3 }}
          />
          <Line
            type="monotone"
            dataKey="output_tokens"
            name="Output"
            stroke="#60a5fa"
            strokeWidth={1.5}
            dot={false}
            activeDot={{ r: 3 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
