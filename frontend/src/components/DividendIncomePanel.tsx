import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { formatMoney } from "../lib/format";
import { chartTheme } from "../lib/theme";
import type { MonthlyIncome } from "../types/portfolio";

type DividendIncomePanelProps = {
  income: MonthlyIncome[];
  referenceDate?: Date;
};

type IncomeBar = {
  key: string;
  label: string;
  fullLabel: string;
  amount: number;
  inProgress: boolean;
};

export function summarizeDividendIncome(income: MonthlyIncome[], referenceDate = new Date()) {
  const currentKey = monthKey(referenceDate);
  const currentYear = String(referenceDate.getFullYear());
  const bars: IncomeBar[] = income.map((entry) => {
    const [year, month] = entry.month.split("-").map(Number);
    const date = new Date(year, month - 1, 1);
    return {
      key: entry.month,
      label: date.toLocaleString("en-US", { month: "short" }),
      fullLabel: date.toLocaleString("en-US", { month: "long", year: "numeric" }),
      amount: entry.amount.amount,
      inProgress: entry.month === currentKey
    };
  });
  const trailingTotal = bars.reduce((total, bar) => total + bar.amount, 0);
  const yearToDate = bars
    .filter((bar) => bar.key.startsWith(`${currentYear}-`))
    .reduce((total, bar) => total + bar.amount, 0);
  return { bars, trailingTotal, yearToDate };
}

/** Dividend, interest and fund-distribution income for the trailing 12 months. */
export function DividendIncomePanel({ income, referenceDate = new Date() }: DividendIncomePanelProps) {
  if (!income.length) {
    return null;
  }
  const { bars, trailingTotal, yearToDate } = summarizeDividendIncome(income, referenceDate);
  const hasIncome = bars.some((bar) => bar.amount !== 0);

  return (
    <section className="account-daily-summary dividend-income surface" aria-labelledby="dividend-income-title">
      <div className="account-daily-summary-header">
        <div>
          <p className="account-daily-summary-eyebrow">Income</p>
          <h2 id="dividend-income-title">Dividend income by month</h2>
        </div>
        <dl className="dividend-income-stats">
          <div>
            <dt>Last 12 months</dt>
            <dd className="tabular-nums">{formatMoney(trailingTotal)}</dd>
          </div>
          <div>
            <dt>Year to date</dt>
            <dd className="tabular-nums">{formatMoney(yearToDate)}</dd>
          </div>
        </dl>
      </div>
      {hasIncome ? (
        <div className="dividend-income-chart" role="img" aria-label={`Dividend income for the last 12 months totals ${formatMoney(trailingTotal)}`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={bars} margin={{ top: 22, right: 12, bottom: 0, left: 12 }} barCategoryGap="28%">
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={{ stroke: chartTheme.grid }}
                tick={{ fill: chartTheme.axis, fontSize: 12 }}
                interval={0}
              />
              <Tooltip
                cursor={{ fill: chartTheme.grid }}
                formatter={(value) => [formatMoney(Number(value ?? 0)), "Income"]}
                labelFormatter={(_label, payload) => {
                  const bar = payload?.[0]?.payload as IncomeBar | undefined;
                  if (!bar) return "";
                  return bar.inProgress ? `${bar.fullLabel} · month in progress` : bar.fullLabel;
                }}
              />
              <Bar dataKey="amount" radius={[4, 4, 0, 0]} maxBarSize={38} isAnimationActive={false}>
                {bars.map((bar) => (
                  <Cell
                    key={bar.key}
                    fill={chartTheme.gainStroke}
                    fillOpacity={bar.inProgress ? 0.5 : 0.9}
                  />
                ))}
                <LabelList
                  dataKey="amount"
                  position="top"
                  className="dividend-income-label"
                  formatter={(value) => (Number(value) ? formatBarLabel(Number(value)) : "")}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="dividend-income-empty">No dividends or interest were paid in the last 12 months.</p>
      )}
    </section>
  );
}

function monthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function formatBarLabel(value: number) {
  return Math.abs(value) >= 1000
    ? `$${(value / 1000).toFixed(1)}k`
    : `$${value.toFixed(value >= 100 ? 0 : 2)}`;
}
