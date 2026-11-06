import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { formatMoney } from "../lib/format";
import { chartTheme } from "../lib/theme";
import type { AllocationSlice } from "../types/portfolio";

const colors = chartTheme.allocation;

type AllocationChartProps = {
  allocation: AllocationSlice[];
};

export function AllocationChart({ allocation }: AllocationChartProps) {
  const data = allocation.map((slice) => ({
    name: slice.label,
    value: slice.value.amount,
    currency: slice.value.currency,
    percent: slice.percent
  }));

  const totalValue = allocation.reduce((sum, slice) => sum + slice.value.amount, 0);
  const currency = allocation[0]?.value.currency ?? "USD";

  return (
    <section className="surface p-5" aria-labelledby="allocation-chart-title">
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 id="allocation-chart-title" className="text-base font-semibold text-ink-900">
            Allocation
          </h2>
          <p className="text-xs text-ink-500 sm:text-sm">Current position weights &amp; asset classes</p>
        </div>
        {allocation.length > 0 ? (
          <span className="text-xs font-semibold tabular-nums text-primary-400">
            {formatMoney({ amount: totalValue, currency })} total
          </span>
        ) : null}
      </div>

      {allocation.length > 0 ? (
        <div className="grid min-h-72 grid-cols-1 items-center gap-6 sm:grid-cols-[minmax(200px,1.2fr)_minmax(200px,1fr)]">
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={66}
                  outerRadius={96}
                  paddingAngle={1}
                  cornerRadius={2}
                  stroke="none"
                >
                  {data.map((entry, index) => (
                    <Cell
                      key={`${entry.name}-${index}`}
                      fill={colors[index % colors.length]}
                      stroke="#071712"
                      strokeWidth={1}
                    />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value: any, name: any, item: any) => [
                    `${formatMoney(Number(value), item?.payload?.currency ?? currency)} (${(item?.payload?.percent ?? 0).toFixed(1)}%)`,
                    "Allocation"
                  ]}
                  contentStyle={{
                    borderRadius: 4,
                    border: `1px solid ${chartTheme.tooltipBorder}`,
                    backgroundColor: chartTheme.tooltipBg,
                    color: chartTheme.text,
                    boxShadow: chartTheme.tooltipShadow
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div className="flex max-h-64 flex-col gap-2 overflow-y-auto pr-1">
            {allocation.map((slice, index) => (
              <div
                key={`${slice.label}-${index}`}
                className="flex items-center justify-between gap-3 rounded p-1.5 transition hover:bg-primary-50/40"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-sm"
                    style={{ backgroundColor: colors[index % colors.length] }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-xs font-medium text-ink-900 sm:text-sm">
                    {slice.label}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2 text-right">
                  <span className="text-xs text-ink-500 tabular-nums">
                    {formatMoney(slice.value)}
                  </span>
                  <span className="w-12 text-right text-xs font-semibold tabular-nums text-primary-400">
                    {slice.percent.toFixed(1)}%
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex min-h-72 items-center justify-center border border-dashed border-ink-200 bg-ink-50 px-6 text-center">
          <p className="max-w-sm text-sm text-ink-500">
            Allocation appears after real holdings are imported or synced for the selected account.
          </p>
        </div>
      )}
    </section>
  );
}
