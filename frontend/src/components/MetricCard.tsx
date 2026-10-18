import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

type MetricCardProps = {
  label: string;
  value: ReactNode;
  detail: ReactNode;
  icon: LucideIcon;
  tone?: "green" | "blue" | "amber" | "slate";
};

const toneClass = {
  green: "border border-ink-200 bg-ink-100 text-primary-500",
  blue: "border border-ink-200 bg-ink-100 text-primary-500",
  amber: "border border-ink-200 bg-ink-100 text-amber-400",
  slate: "border border-ink-200 bg-ink-100 text-ink-500"
};

export function MetricCard({ label, value, detail, icon: Icon, tone = "green" }: MetricCardProps) {
  return (
    <section className="surface p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-ink-500">{label}</p>
          <div className="mt-2 truncate text-2xl font-semibold text-ink-900">{value}</div>
        </div>
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-sm ${toneClass[tone]}`}>
          <Icon size={20} aria-hidden="true" />
        </div>
      </div>
      <div className="mt-4 text-sm text-ink-500">{detail}</div>
    </section>
  );
}
