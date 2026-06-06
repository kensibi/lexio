import { TrendingUp, TrendingDown } from "lucide-react";

interface MetricCardProps {
  label: string;
  value: string;
  change?: number;
  icon: React.ComponentType<{ className?: string }>;
  subtitle?: string;
}

export function MetricCard({ label, value, change, icon: Icon, subtitle }: MetricCardProps) {
  return (
    <div className="card-base p-5">
      <div className="flex items-start justify-between mb-3">
        <span className="text-[11px] font-medium text-[#6b7280] uppercase tracking-wide">{label}</span>
        <div className="w-7 h-7 rounded bg-[#f1f5f9] flex items-center justify-center">
          <Icon className="w-3.5 h-3.5 text-[#6b7280]" />
        </div>
      </div>
      <div className="text-[22px] font-semibold text-[#0f172a] leading-none mb-1">{value}</div>
      {subtitle && <p className="text-[11px] text-[#9ca3af] mt-1">{subtitle}</p>}
      {change !== undefined && (
        <div className={`flex items-center gap-1 mt-2 text-[11px] font-medium ${change >= 0 ? "text-[#3ecf8e]" : "text-[#cc4b4b]"}`}>
          {change >= 0
            ? <TrendingUp className="w-3 h-3" />
            : <TrendingDown className="w-3 h-3" />
          }
          <span>{Math.abs(change)}% vs last month</span>
        </div>
      )}
    </div>
  );
}
