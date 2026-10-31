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
    percent: slice.percent
  }));

  return (
    <section className="surface p-5">
      <div className="mb-5">
        <h2 className="text-base font-semibold text-ink-900">Allocation</h2>
        <p className="text-sm text-ink-500">Current position weights</p>
      </div>
      {allocation.length > 0 ? (
        <div className="grid min-h-72 grid-cols-[minmax(220px,1fr)_minmax(190px,auto)] items-center gap-5">
          <ResponsiveContainer width="100%" height={250}>
            <PieChart>
              <Pie
                data={data}
                dataKey="value"
                nameKey="name"
                innerRadius={66}
                outerRadius={96}
                paddingAngle={0}
                cornerRadius={0}
                stroke="none"
              >
                {data.map((entry, index) => (
                  <Cell key={`${entry.name}-${index}`} fill={colors[index % colors.length]} stroke="none" />
                ))}
              </Pie>
              <Tooltip
                formatter={(value) => [formatMoney(Number(value)), "Value"]}
                contentStyle={{
                  borderRadius: 2,
                  border: `1px solid ${chartTheme.tooltipBorder}`,
                  backgroundColor: chartTheme.tooltipBg,
                  color: chartTheme.text,
                  boxShadow: "none"
                }}
              />
            </PieChart>
          </ResponsiveContainer>
          <div className="allocation-legend">
            {allocation.map((slice, index) => (
              <div key={`${slice.label}-${index}`} className="allocation-legend-row">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0"
                    style={{ backgroundColor: colors[index % colors.length] }}
                  />
                  <span className="truncate text-sm font-medium text-ink-900">{slice.label}</span>
                </div>
                <span className="shrink-0 text-sm tabular-nums text-ink-800">
                  {slice.percent.toFixed(1)}%
                </span>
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
