import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

type MetricCardProps = {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  icon: LucideIcon;
  tone?: "green" | "blue" | "amber" | "slate";
};

const toneClass = {
  green: "text-primary-500",
  blue: "text-primary-500",
  amber: "text-amber-400",
  slate: "text-ink-500"
};

export function MetricCard({ label, value, detail, icon: Icon, tone = "green" }: MetricCardProps) {
  return (
    <section className="portfolio-summary-metric">
      <div className="flex items-start justify-between gap-4">
        <p className="min-w-0 text-sm font-medium text-ink-500">{label}</p>
        <div className={`flex h-7 w-7 shrink-0 items-center justify-center ${toneClass[tone]}`}>
          <Icon size={20} aria-hidden="true" />
        </div>
      </div>
      <div className="midas-metric-value mt-2 whitespace-nowrap text-2xl font-semibold text-ink-900">{value}</div>
      {detail ? <div className="mt-2 text-xs text-ink-500 sm:text-sm">{detail}</div> : null}
    </section>
  );
}
