import { useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import { formatMoney } from "../lib/format";
import { chartMoneyAxisFormatter, chartValueDomain } from "../lib/chartDomain";
import { chartTheme } from "../lib/theme";
import { chartAxisProps, useCompactLayout } from "../lib/useCompactLayout";
import { performancePeriodOptions, type PerformancePeriod } from "../lib/activityPeriods";
import type { PerformancePoint } from "../types/portfolio";

type PerformanceSeries = "investments" | "checking" | "savings";
const SERIES_LABEL: Record<PerformanceSeries, string> = { investments: "Investments", checking: "Checking", savings: "Savings" };
const SAVINGS_COLOR = "#5aa9e6";

type PerformanceChartProps = {
  points: PerformancePoint[];
  period: PerformancePeriod;
  onPeriodChange: (period: PerformancePeriod) => void;
  showSeriesSelector?: boolean;
};

export function PerformanceChart({
  points,
  period,
  onPeriodChange,
  showSeriesSelector = true
}: PerformanceChartProps) {
  const [visibleSeries, setVisibleSeries] = useState<Record<PerformanceSeries, boolean>>({
    investments: true,
    checking: true,
    savings: true
  });
  // Savings appears only for people who have a savings account.
  const hasSavings = points.some((point) => point.savings);
  const seriesOptions: PerformanceSeries[] = hasSavings ? ["investments", "checking", "savings"] : ["investments", "checking"];
  const bucketed = bucketPerformancePoints(points, period);
  const displayedSeries = showSeriesSelector
    ? visibleSeries
    : { investments: true, checking: false, savings: false };
  const data = bucketed.map((point) => ({
    date: formatPerformanceLabel(point.date, period),
    fullDate: point.date,
    investments: showSeriesSelector
      ? point.investments?.amount ?? null
      : point.value.amount,
    checking: showSeriesSelector ? point.checking?.amount ?? null : null,
    savings: showSeriesSelector ? point.savings?.amount ?? null : null
  }));
  const selectedValues = data.flatMap((point) => [
    ...(displayedSeries.investments ? [point.investments] : []),
    ...(displayedSeries.checking ? [point.checking] : []),
    ...(displayedSeries.savings && hasSavings ? [point.savings] : [])
  ]).filter((value): value is number => value !== null);
  const hasHistory = data.length > 1 && selectedValues.length > 0;
  const yDomain = chartValueDomain(selectedValues);
  // Phones: narrow value axis at the far left, smaller labels, fewer dates.
  const axis = chartAxisProps(useCompactLayout());

  function toggleSeries(series: PerformanceSeries) {
    setVisibleSeries((current) => {
      const next = { ...current, [series]: !current[series] };
      return next.investments || next.checking || (hasSavings && next.savings) ? next : current;
    });
  }

  return (
    <section className="surface p-4 sm:p-5" aria-labelledby="performance-chart-title">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 sm:mb-5 sm:gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div>
              <h2 id="performance-chart-title" className="text-base font-semibold text-ink-900">
                Historical Value
              </h2>
              <p className="text-xs text-ink-500 sm:text-sm">Value over time</p>
            </div>
            {showSeriesSelector ? (
              <div className="flex items-center gap-3 text-xs font-semibold text-ink-700" aria-label="Performance series">
                {seriesOptions.map((series) => (
                  <label key={series} className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={visibleSeries[series]}
                      onChange={() => toggleSeries(series)}
                      className="h-3.5 w-3.5 accent-primary-500"
                    />
                    <span>{SERIES_LABEL[series]}</span>
                  </label>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <div className="inline-flex max-w-full flex-wrap items-center gap-1 border border-ink-200 bg-panel p-1 max-sm:grid max-sm:w-full max-sm:grid-cols-4" aria-label="Performance period">
          {performancePeriodOptions.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`h-8 px-3 text-xs font-semibold transition ${
                period === option.id ? "ui-active" : "text-ink-900 hover:bg-primary-50 hover:text-primary-500"
              }`}
              onClick={() => onPeriodChange(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {hasHistory ? (
        <div className="h-60 sm:h-72">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={axis.margin}>
              <defs>
                <linearGradient id="investmentPerformanceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={chartTheme.performanceStroke} stopOpacity={0.35} />
                  <stop offset="95%" stopColor={chartTheme.performanceFill} stopOpacity={0} />
                </linearGradient>
                <linearGradient id="savingsPerformanceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={SAVINGS_COLOR} stopOpacity={0.28} />
                  <stop offset="95%" stopColor={SAVINGS_COLOR} stopOpacity={0} />
                </linearGradient>
                <linearGradient id="checkingPerformanceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#e0ad45" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#e0ad45" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={chartTheme.grid} vertical={false} />
              <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={axis.xTickGap} tick={{ fill: chartTheme.axis, fontSize: axis.fontSize }} />
              <YAxis
                width={axis.yWidth}
                tickLine={false}
                axisLine={false}
                domain={yDomain}
                tick={{ fill: chartTheme.axis, fontSize: axis.fontSize }}
                tickFormatter={chartMoneyAxisFormatter(yDomain)}
              />
              <Tooltip
                labelFormatter={(_, payload) => {
                  const fullDate = payload?.[0]?.payload?.fullDate;
                  return fullDate ? String(fullDate) : "";
                }}
                itemSorter={(item) => -Number(item.value ?? 0)}
                formatter={(value, name) => [formatMoney(Number(value)), SERIES_LABEL[name as PerformanceSeries] ?? String(name)]}
                contentStyle={{
                  borderRadius: 4,
                  border: `1px solid ${chartTheme.tooltipBorder}`,
                  backgroundColor: chartTheme.tooltipBg,
                  color: chartTheme.text,
                  boxShadow: chartTheme.tooltipShadow
                }}
              />
              {displayedSeries.investments ? (
                <Area type="linear" dataKey="investments" name="investments" stroke={chartTheme.performanceStroke} strokeWidth={2} fill="url(#investmentPerformanceFill)" />
              ) : null}
              {displayedSeries.checking ? (
                <Area type="linear" dataKey="checking" name="checking" stroke="#e0ad45" strokeWidth={2} fill="url(#checkingPerformanceFill)" />
              ) : null}
              {displayedSeries.savings && hasSavings ? (
                <Area type="linear" dataKey="savings" name="savings" stroke={SAVINGS_COLOR} strokeWidth={2} fill="url(#savingsPerformanceFill)" />
              ) : null}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="flex h-72 flex-col items-center justify-center border border-dashed border-ink-200 bg-ink-50 px-6 text-center">
          {data.length === 1 ? (
            <>
              <p className="text-sm font-semibold text-ink-900">Single snapshot recorded</p>
              <p className="mt-1 text-sm font-medium text-primary-400">
                Current value: {formatMoney((displayedSeries.investments ? data[0].investments ?? 0 : 0) + (displayedSeries.checking ? data[0].checking ?? 0 : 0) + (displayedSeries.savings ? data[0].savings ?? 0 : 0))} on {data[0].fullDate}
              </p>
              <p className="mt-2 max-w-md text-xs text-ink-500">
                A performance trend line will automatically appear once a second snapshot arrives for this period.
              </p>
            </>
          ) : points.length > 0 ? (
            <>
              <p className="text-sm font-semibold text-ink-900">No snapshots in this period</p>
              <p className="mt-2 max-w-md text-xs text-ink-500">
                No snapshots match the selected filter ({period}). Try a longer period to view broader history.
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold text-ink-900">No history yet</p>
              <p className="mt-2 max-w-md text-xs text-ink-500">
                Each import or sync can save another snapshot. As more account snapshots arrive, this chart fills in automatically.
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

export function bucketPerformancePoints(
  points: PerformancePoint[],
  period: PerformancePeriod,
  referenceDate = new Date()
) {
  const rangeStart = performanceRangeStart(period, referenceDate);
  return [...points]
    .sort((left, right) => left.date.localeCompare(right.date))
    .filter((point) => {
      const date = new Date(`${point.date}T00:00:00`);
      return date >= rangeStart && date <= referenceDate && isUsTradingDay(date);
    });
}

/**
 * Full US equity-market holidays. Early-close sessions remain trading days;
 * only weekends and full-day market closures are excluded from the chart.
 */
export function isUsTradingDay(date: Date) {
  const day = date.getDay();
  if (day === 0 || day === 6) return false;
  const dateKey = toDateKey(date);
  return ![date.getFullYear() - 1, date.getFullYear(), date.getFullYear() + 1]
    .some((year) => usMarketHolidays(year).has(dateKey));
}

function usMarketHolidays(year: number) {
  const holidays = new Set<string>();
  addObservedHoliday(holidays, year, 0, 1); // New Year's Day
  if (year >= 2022) addObservedHoliday(holidays, year, 5, 19); // Juneteenth
  addObservedHoliday(holidays, year, 6, 4); // Independence Day
  addObservedHoliday(holidays, year, 11, 25); // Christmas Day
  holidays.add(toDateKey(nthWeekday(year, 0, 1, 3))); // MLK Day
  holidays.add(toDateKey(nthWeekday(year, 1, 1, 3))); // Presidents' Day
  holidays.add(toDateKey(daysFrom(easterSunday(year), -2))); // Good Friday
  holidays.add(toDateKey(lastWeekday(year, 4, 1))); // Memorial Day
  holidays.add(toDateKey(nthWeekday(year, 8, 1, 1))); // Labor Day
  holidays.add(toDateKey(nthWeekday(year, 10, 4, 4))); // Thanksgiving
  return holidays;
}

function addObservedHoliday(holidays: Set<string>, year: number, month: number, day: number) {
  const holiday = new Date(year, month, day);
  if (holiday.getDay() === 6) {
    holiday.setDate(day - 1);
  } else if (holiday.getDay() === 0) {
    holiday.setDate(day + 1);
  }
  holidays.add(toDateKey(holiday));
}

function nthWeekday(year: number, month: number, weekday: number, occurrence: number) {
  const date = new Date(year, month, 1);
  date.setDate(1 + ((weekday - date.getDay() + 7) % 7) + (occurrence - 1) * 7);
  return date;
}

function lastWeekday(year: number, month: number, weekday: number) {
  const date = new Date(year, month + 1, 0);
  date.setDate(date.getDate() - ((date.getDay() - weekday + 7) % 7));
  return date;
}

function easterSunday(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31) - 1;
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month, day);
}

function daysFrom(date: Date, amount: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + amount);
  return result;
}

function toDateKey(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function performanceRangeStart(period: PerformancePeriod, referenceDate: Date) {
  const start = new Date(referenceDate);
  if (period === "ytd") {
    return new Date(referenceDate.getFullYear(), 0, 1);
  }
  const years = period === "1y" ? 1 : period === "2y" ? 2 : 0;
  if (years > 0) {
    start.setFullYear(start.getFullYear() - years);
    return start;
  }
  start.setMonth(start.getMonth() - 1);
  return start;
}

function formatPerformanceLabel(dateValue: string, period: PerformancePeriod) {
  const date = new Date(`${dateValue}T00:00:00`);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: period === "1m" ? undefined : "2-digit"
  }).format(date);
}
