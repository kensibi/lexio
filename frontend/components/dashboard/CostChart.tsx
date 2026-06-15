"use client";

import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Cell
} from "recharts";

const MOCK_DATA = [
  { model: "claude-opus-4",   cost: 42.8 },
  { model: "gpt-4o",          cost: 28.1 },
  { model: "claude-sonnet-4", cost: 18.5 },
  { model: "gemini-1.5-pro",  cost: 9.2 },
  { model: "gpt-4o-mini",     cost: 3.4 },
];

const COLORS = ["#8b5cf6", "#a78bfa", "#7c3aed", "#6d28d9", "#c4b5fd"];

const CustomTooltip = ({ active, payload }: { active?: boolean; payload?: Array<{ payload: { model: string }; value: number }> }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-white border border-[#e5e7eb] rounded shadow-sm px-3 py-2">
      <p className="text-[11px] font-medium text-[#374151]">{payload[0].payload.model}</p>
      <p className="text-[11px] text-[#0f172a]">${payload[0].value.toFixed(2)}</p>
    </div>
  );
};

export function CostChart() {
  return (
    <div className="card-base p-5">
      <div className="mb-4">
        <h3 className="text-[13px] font-semibold text-[#0f172a]">Cost by Model</h3>
        <p className="text-[11px] text-[#6b7280]">Last 30 days (USD)</p>
      </div>
      <ResponsiveContainer width="100%" height={200}>
        <BarChart data={MOCK_DATA} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
          <XAxis
            type="number"
            tickFormatter={v => `$${v}`}
            tick={{ fontSize: 10, fill: "#9ca3af" }}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            type="category"
            dataKey="model"
            tick={{ fontSize: 10, fill: "#6b7280" }}
            tickLine={false}
            axisLine={false}
            width={110}
          />
          <Tooltip content={<CustomTooltip />} />
          <Bar dataKey="cost" radius={[0, 3, 3, 0]} maxBarSize={16}>
            {MOCK_DATA.map((_, idx) => (
              <Cell key={idx} fill={COLORS[idx % COLORS.length]} fillOpacity={0.85} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
