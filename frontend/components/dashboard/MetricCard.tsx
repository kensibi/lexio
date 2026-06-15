import { TrendingUp, TrendingDown } from "lucide-react";

interface MetricCardProps {
  label: string;
  value: string;
  change?: number;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  subtitle?: string;
  accentColor?: string;
}

export function MetricCard({ label, value, change, icon: Icon, subtitle, accentColor = "#8b5cf6" }: MetricCardProps) {
  return (
    <div
      className="rounded-xl p-5 border"
      style={{ background: "rgba(14,15,26,0.8)", borderColor: "rgba(255,255,255,0.06)" }}
    >
      <div className="flex items-center justify-between mb-4">
        <span className="text-[11px] font-medium uppercase tracking-widest" style={{ color: "#5a5a7a" }}>{label}</span>
        <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: `${accentColor}15` }}>
          <Icon className="w-3.5 h-3.5" style={{ color: accentColor }} />
        </div>
      </div>
      <div className="text-[26px] font-light tracking-tight leading-none mb-1" style={{ color: "#eeeeff" }}>{value}</div>
      {subtitle && <p className="text-[11px] mt-1.5" style={{ color: "#5a5a7a" }}>{subtitle}</p>}
      {change !== undefined && (
        <div className="flex items-center gap-1 mt-2 text-[11px] font-medium" style={{ color: change >= 0 ? "#8b5cf6" : "#cc4b4b" }}>
          {change >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
          <span>{Math.abs(change)}% vs last month</span>
        </div>
      )}
    </div>
  );
}
