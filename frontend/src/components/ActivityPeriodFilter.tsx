import {
  activityPeriodOptions,
  formatActivityPeriodRange,
  formatMonthLabel,
  getActivityPeriodRange,
  type ActivityPeriod
} from "../lib/activityPeriods";

type ActivityPeriodFilterProps = {
  period: ActivityPeriod;
  onChange: (period: ActivityPeriod) => void;
  selectedMonth?: string | null;
  disabled?: boolean;
};

export function ActivityPeriodFilter({
  period,
  onChange,
  selectedMonth = null,
  disabled = false
}: ActivityPeriodFilterProps) {
  const range = getActivityPeriodRange(period, new Date(), selectedMonth);
  const rangeLabel =
    period === "monthly" && selectedMonth
      ? formatMonthLabel(selectedMonth)
      : range
        ? formatActivityPeriodRange(range)
        : period === "monthly"
          ? "Select a month in the chart"
          : "";

  return (
    <section
      className="mb-5 flex flex-wrap items-center justify-between gap-3 border border-ink-200 bg-panel px-4 py-3"
      
    >
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-2">
          {activityPeriodOptions.map((option) => {
            const active = option.id === period;
            return (
              <button
                key={option.id}
                type="button"
                className={`h-9 px-3 text-sm font-semibold transition ${
                  active ? "ui-active" : "border border-ink-200 bg-ink-50 text-ink-600 hover:bg-primary-50 hover:text-primary-500"
                }`}
                
                onClick={() => onChange(option.id)}
                disabled={disabled}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
      {rangeLabel ? <p className="text-sm text-ink-500">{rangeLabel}</p> : null}
    </section>
  );
}
