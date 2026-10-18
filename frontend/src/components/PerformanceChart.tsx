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
import type { PerformancePoint } from "../types/portfolio";

type PerformanceChartProps = {
  points: PerformancePoint[];
  accountLabel?: string | null;
};

export function PerformanceChart({ points, accountLabel }: PerformanceChartProps) {
  const data = points.map((point) => ({
    date: point.date.slice(5),
    fullDate: point.date,
    value: point.value.amount
  }));
  const hasHistory = points.length > 1;
  const yDomain = chartValueDomain(data.map((point) => point.value));

  return (
    <section className="surface p-5">
      <div className="mb-5 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-ink-900">Historical Value</h2>
          <p className="text-sm text-ink-500">
            {accountLabel ? `${accountLabel} · value over time` : "Portfolio value over time"}
          </p>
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
                  color: "#e8f4ff",
                  boxShadow: chartTheme.tooltipShadow
                }}
              />
              <Area
                type="monotone"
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
