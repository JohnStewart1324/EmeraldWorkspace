import { useMemo } from "react";
import { formatMonthLabel, todayDateKey, type ActivityMonthOption, type ActivityPeriod } from "../lib/activityPeriods";
import { ActivityCalendar } from "./ActivityPeriodFilter";

export type ActivityDateSelection = {
  availableMonths: ActivityMonthOption[];
  selectedMonth: string | null;
  onSelectMonth: (month: string | null) => void;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
  selectedQuarter: string | null;
  onSelectQuarter: (quarter: string) => void;
  selectedYear: string | null;
  onSelectYear: (year: string) => void;
};

/** Periods that need a specific day, week, month, quarter or year chosen. */
export function periodNeedsDate(period: ActivityPeriod): boolean {
  return period === "daily" || period === "weekly" || period === "monthly" || period === "quarterly" || period === "yearly";
}

export function quarterOptions() {
  return Array.from({ length: 8 }, (_, index) => {
    const date = new Date();
    date.setMonth(date.getMonth() - index * 3);
    const quarter = Math.floor(date.getMonth() / 3) + 1;
    const value = `${date.getFullYear()}-Q${quarter}`;
    return { value, label: `${value} (${formatMonthLabel(`${date.getFullYear()}-${String((quarter - 1) * 3 + 1).padStart(2, "0")}`)})` };
  });
}

export function yearOptions() {
  return Array.from({ length: 3 }, (_, index) => {
    const year = String(new Date().getFullYear() - index);
    return { value: year, label: year };
  });
}

/**
 * The day/week calendar, month, quarter or year picker for the chosen period.
 * Shown under the period buttons, and in the statement panel on wide screens.
 */
export function ActivityDateSelector({ period, selection }: { period: ActivityPeriod; selection: ActivityDateSelection }) {
  const monthsByYear = useMemo(() => {
    const groups = new Map<string, ActivityMonthOption[]>();
    for (const month of selection.availableMonths) {
      const year = month.id.slice(0, 4);
      groups.set(year, [...(groups.get(year) ?? []), month]);
    }
    return [...groups.entries()].sort(([left], [right]) => right.localeCompare(left));
  }, [selection.availableMonths]);

  if (!periodNeedsDate(period)) return null;
  const fieldClass = "activity-date-select w-full max-w-[16rem] border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900";
  const label = period === "daily" ? "Day" : period === "weekly" ? "Week" : period === "monthly" ? "Month" : period === "quarterly" ? "Quarter" : "Year";

  return (
    <div className="activity-date-selector flex flex-col gap-1 text-sm">
      <span className="text-xs font-semibold uppercase tracking-wide text-ink-500">{label}</span>
      {period === "daily" || period === "weekly" ? (
        <ActivityCalendar
          selectedDate={selection.selectedDate ?? todayDateKey()}
          mode={period}
          onSelectDate={(date) => selection.onSelectDate(date)}
        />
      ) : period === "monthly" ? (
        <select
          className={fieldClass}
          value={selection.selectedMonth ?? ""}
          onChange={(event) => selection.onSelectMonth(event.target.value || null)}
          aria-label="Activity month"
        >
          <option value="">All</option>
          {monthsByYear.map(([year, months]) => (
            <optgroup key={year} label={year}>
              {months.map((month) => (
                <option key={month.id} value={month.id}>{formatMonthLabel(month.id).replace(` ${year}`, "")}</option>
              ))}
            </optgroup>
          ))}
        </select>
      ) : period === "quarterly" ? (
        <select className={fieldClass} value={selection.selectedQuarter ?? ""} onChange={(event) => selection.onSelectQuarter(event.target.value)} aria-label="Activity quarter">
          {quarterOptions().map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      ) : (
        <select className={fieldClass} value={selection.selectedYear ?? ""} onChange={(event) => selection.onSelectYear(event.target.value)} aria-label="Activity year">
          {yearOptions().map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      )}
    </div>
  );
}
