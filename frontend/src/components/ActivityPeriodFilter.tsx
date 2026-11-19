import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { activityPeriodOptions, formatMonthLabel, type ActivityPeriod } from "../lib/activityPeriods";

type ActivityPeriodFilterProps = {
  period: ActivityPeriod;
  onChange: (period: ActivityPeriod) => void;
  customStartDate: string;
  customEndDate: string;
  onCustomStartDateChange: (date: string) => void;
  onCustomEndDateChange: (date: string) => void;
  disabled?: boolean;
  /** Day/month/quarter/year picker shown under the buttons when the period needs one. */
  dateSelector?: ReactNode;
  /** Only show the picker on stacked layouts, where a side panel would otherwise hold it. */
  dateSelectorCompactOnly?: boolean;
};

export function ActivityPeriodFilter({
  period,
  onChange,
  customStartDate,
  customEndDate,
  onCustomStartDateChange,
  onCustomEndDateChange,
  disabled = false,
  dateSelector = null,
  dateSelectorCompactOnly = false
}: ActivityPeriodFilterProps) {
  return (
    <section
      className="mb-5 inline-flex max-w-full flex-wrap items-center gap-2 border border-ink-200 bg-panel px-3 py-2"
      aria-label="Activity period"
    >
      {activityPeriodOptions.map((option) => {
        const active = option.id === period;
        return (
          <button
            key={option.id}
            type="button"
            className={`h-9 px-3 text-sm font-semibold transition ${
              active ? "ui-active" : "border border-ink-200 bg-ink-50 text-ink-900 hover:bg-primary-50 hover:text-primary-500"
            }`}
            onClick={() => onChange(option.id)}
            disabled={disabled}
          >
            {option.label}
          </button>
        );
      })}
      <button
        type="button"
        className={`h-9 px-3 text-sm font-semibold transition ${
          period === "custom" ? "ui-active" : "border border-ink-200 bg-ink-50 text-ink-900 hover:bg-primary-50 hover:text-primary-500"
        }`}
        onClick={() => onChange("custom")}
        disabled={disabled}
      >
        Custom
      </button>
      {period === "custom" ? (
        <div className="flex w-full flex-wrap items-center gap-2 border-t border-ink-200 pt-2">
          <label className="flex items-center gap-2 text-xs font-semibold text-ink-500">
            From
            <input
              type="date"
              value={customStartDate}
              onChange={(event) => onCustomStartDateChange(event.target.value)}
              disabled={disabled}
              aria-label="Custom activity start date"
              className="border border-ink-200 bg-ink-50 px-2 py-1 text-sm font-normal text-ink-900"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold text-ink-500">
            To
            <input
              type="date"
              value={customEndDate}
              onChange={(event) => onCustomEndDateChange(event.target.value)}
              disabled={disabled}
              aria-label="Custom activity end date"
              className="border border-ink-200 bg-ink-50 px-2 py-1 text-sm font-normal text-ink-900"
            />
          </label>
        </div>
      ) : null}
      {dateSelector ? (
        <div className={`period-date-picker w-full border-t border-ink-200 pt-2${dateSelectorCompactOnly ? " compact-only" : ""}`}>
          {dateSelector}
        </div>
      ) : null}
    </section>
  );
}

type ActivityCalendarProps = {
  selectedDate: string;
  onSelectDate: (date: string) => void;
  mode?: "daily" | "weekly";
};

export function ActivityCalendar({ selectedDate, onSelectDate, mode = "daily" }: ActivityCalendarProps) {
  const [visibleMonth, setVisibleMonth] = useState(() => selectedDate.slice(0, 7));
  useEffect(() => setVisibleMonth(selectedDate.slice(0, 7)), [selectedDate]);

  const days = useMemo(() => {
    const [year, month] = visibleMonth.split("-").map(Number);
    const firstDay = new Date(year, month - 1, 1).getDay();
    const count = new Date(year, month, 0).getDate();
    return Array.from({ length: firstDay + count }, (_, index) =>
      index < firstDay ? null : `${visibleMonth}-${String(index - firstDay + 1).padStart(2, "0")}`
    );
  }, [visibleMonth]);

  const moveMonth = (amount: number) => {
    const [year, month] = visibleMonth.split("-").map(Number);
    const next = new Date(year, month - 1 + amount, 1);
    setVisibleMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`);
  };

  return (
    <div
      className="activity-calendar border border-ink-200 bg-ink-50 p-3"
      aria-label="Choose activity day"
      onClick={(event) => event.stopPropagation()}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <button type="button" className="icon-button h-8 w-8" onClick={() => moveMonth(-1)} aria-label="Previous month">
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <span className="text-sm font-semibold text-ink-900">{formatMonthLabel(visibleMonth)}</span>
        <button type="button" className="icon-button h-8 w-8" onClick={() => moveMonth(1)} aria-label="Next month">
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold uppercase text-ink-500">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <span key={day}>{day[0]}</span>)}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {days.map((day, index) => day ? (
          <button
            key={day}
            type="button"
            className={`h-8 text-xs font-semibold ${day === selectedDate || (mode === "weekly" && isSameWeek(day, selectedDate)) ? "ui-active" : "text-ink-900 hover:bg-primary-50 hover:text-primary-500"}`}
            onClick={() => onSelectDate(day)}
            aria-label={`Activity for ${day}`}
            aria-pressed={day === selectedDate || (mode === "weekly" && isSameWeek(day, selectedDate))}
          >
            {Number(day.slice(-2))}
          </button>
        ) : <span key={`empty-${index}`} className="h-8" aria-hidden="true" />)}
      </div>
    </div>
  );
}

function isSameWeek(left: string, right: string) {
  const toMonday = (value: string) => {
    const date = new Date(`${value}T00:00:00`);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return date.toISOString().slice(0, 10);
  };
  return toMonday(left) === toMonday(right);
}
