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
import { chartValueDomain, formatChartMoneyAxis } from "../lib/chartDomain";
import { chartTheme } from "../lib/theme";
import { performancePeriodOptions, type PerformancePeriod } from "../lib/activityPeriods";
import type { PerformancePoint } from "../types/portfolio";

type PerformanceChartProps = {
  points: PerformancePoint[];
  accountLabel?: string | null;
  period: PerformancePeriod;
  onPeriodChange: (period: PerformancePeriod) => void;
};

export function PerformanceChart({ points, accountLabel, period, onPeriodChange }: PerformanceChartProps) {
  const data = bucketPerformancePoints(points, period).map((point) => ({
    date: formatPerformanceLabel(point.date, period),
    fullDate: point.date,
    value: point.value.amount
  }));
  const hasHistory = points.length > 1;
  const yDomain = chartValueDomain(data.map((point) => point.value));

  return (
    <section className="surface p-5">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-ink-900">Historical Value</h2>
          <p className="text-sm text-ink-500">
            {accountLabel ? `${accountLabel} · value over time` : "Portfolio value over time"}
          </p>
        </div>
        <div className="inline-flex max-w-full flex-wrap items-center gap-1 border border-ink-200 bg-panel p-1" aria-label="Performance period">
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
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
              <defs>
                <linearGradient id="performanceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={chartTheme.performanceFill} stopOpacity={0.35} />
                  <stop offset="95%" stopColor={chartTheme.performanceFill} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={chartTheme.grid} vertical={false} />
              <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fill: chartTheme.axis, fontSize: 12 }} />
              <YAxis
                width={84}
                tickLine={false}
                axisLine={false}
                domain={yDomain}
                tick={{ fill: chartTheme.axis, fontSize: 12 }}
                tickFormatter={formatChartMoneyAxis}
              />
              <Tooltip
                labelFormatter={(_, payload) => {
                  const fullDate = payload?.[0]?.payload?.fullDate;
                  return fullDate ? String(fullDate) : "";
                }}
                formatter={(value) => [formatMoney(Number(value)), "Value"]}
                contentStyle={{
                  borderRadius: 2,
                  border: `1px solid ${chartTheme.tooltipBorder}`,
                  backgroundColor: chartTheme.tooltipBg,
                  color: chartTheme.text,
                  boxShadow: chartTheme.tooltipShadow
                }}
              />
              <Area
                type="linear"
                dataKey="value"
                stroke={chartTheme.performanceStroke}
                strokeWidth={2}
                fill="url(#performanceFill)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div
          className="flex h-72 flex-col items-center justify-center border border-dashed border-ink-200 bg-ink-50 px-6 text-center"
          
        >
          <p className="text-sm font-semibold text-ink-900">No history yet</p>
          <p className="mt-2 max-w-md text-sm text-ink-500">
            Each import or sync can save another snapshot. As more real account snapshots arrive,
            this chart fills in automatically.
          </p>
          {points.length === 1 ? (
            <p className="mt-3 text-sm font-medium text-primary-800">
              Current value: {formatMoney(points[0].value)}
            </p>
          ) : null}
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
  const referenceYear = referenceDate.getFullYear();
  const buckets = new Map<string, PerformancePoint>();

  for (const point of [...points].sort((left, right) => left.date.localeCompare(right.date))) {
    const date = new Date(`${point.date}T00:00:00`);
    if (period === "ytd" && date.getFullYear() !== referenceYear) continue;
    buckets.set(performanceBucketKey(date, period), point);
  }

  return [...buckets.values()];
}

function performanceBucketKey(date: Date, period: PerformancePeriod) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  if (period === "weekly") {
    const monday = new Date(year, date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7));
    return `week-${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, "0")}-${String(monday.getDate()).padStart(2, "0")}`;
  }
  if (period === "monthly" || period === "ytd") return `${year}-${month}`;
  if (period === "quarterly") return `${year}-Q${Math.floor(date.getMonth() / 3) + 1}`;
  return String(year);
}

function formatPerformanceLabel(dateValue: string, period: PerformancePeriod) {
  const date = new Date(`${dateValue}T00:00:00`);
  if (period === "yearly") return String(date.getFullYear());
  if (period === "quarterly") return `Q${Math.floor(date.getMonth() / 3) + 1} '${String(date.getFullYear()).slice(-2)}`;
  if (period === "monthly" || period === "ytd") {
    return new Intl.DateTimeFormat("en-US", { month: "short", year: "2-digit" }).format(date);
  }
  return `${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")}`;
}
