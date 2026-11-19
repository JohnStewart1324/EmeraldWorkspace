import { useMemo } from "react";
import { ArrowDownLeft, ArrowUpRight, Landmark, PiggyBank, Percent, TrendingUp } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { chartMoneyAxisFormatter, chartValueDomain } from "../lib/chartDomain";
import { chartTheme } from "../lib/theme";
import { chartAxisProps, useCompactLayout } from "../lib/useCompactLayout";
import type { Transaction } from "../types/portfolio";
import { formatDate, formatMoney } from "../lib/format";
import { todayDateKey } from "../lib/activityPeriods";
import { savingsEntryKind, summarizeSavings, type SavingsEntryKind } from "../lib/savings";
import { MetricCard } from "./MetricCard";

const KIND_LABEL: Record<SavingsEntryKind, string> = { interest: "Interest", deposit: "Deposit", withdrawal: "Withdrawal" };
const KIND_ICON = { interest: Percent, deposit: ArrowDownLeft, withdrawal: ArrowUpRight };

function monthLabel(key: string, style: "short" | "long" = "short") {
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", style === "short" ? { month: "short" } : { month: "long", year: "numeric" })
    .format(new Date(year, month - 1, 1));
}

const BALANCE_COLOR = "#5aa9e6";

type SavingsChartPoint = { label: string; month: string; saved: number; interest: number; balance: number };

function signedMoney(value: number) {
  return `${value < 0 ? "−" : value > 0 ? "+" : ""}${formatMoney(Math.abs(value))}`;
}

function SavingsMonthTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload: SavingsChartPoint }> }) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <div className="savings-tooltip">
      <strong>{point.month}</strong>
      <dl>
        <dt>Balance</dt><dd>{formatMoney(point.balance)}</dd>
        <dt>Net deposits</dt><dd>{signedMoney(point.saved)}</dd>
        <dt>Interest</dt><dd>{signedMoney(point.interest)}</dd>
      </dl>
    </div>
  );
}

/** Savings accounts: balance, interest, and how much is being saved; no spending tools. */
export function SavingsPanel({ transactions, balance, todayKey = todayDateKey() }: {
  transactions: Transaction[];
  balance: number;
  todayKey?: string;
}) {
  const summary = useMemo(() => summarizeSavings(transactions, balance, todayKey), [transactions, balance, todayKey]);
  const axis = chartAxisProps(useCompactLayout());
  const recent = useMemo(
    () => [...transactions].sort((a, b) => b.trade_date.localeCompare(a.trade_date)).slice(0, 25),
    [transactions]
  );
  const chartData = summary.months.map((month) => ({
    label: monthLabel(month.month),
    month: monthLabel(month.month, "long"),
    saved: Number((month.deposits - month.withdrawals).toFixed(2)),
    interest: Number(month.interest.toFixed(2)),
    balance: Number(month.endingBalance.toFixed(2))
  }));
  const balanceDomain = chartValueDomain(chartData.map((point) => point.balance), 0.15);
  const thisMonthName =monthLabel(summary.thisMonth.month, "long");
  const net = summary.thisMonth.netSaved;

  return (
    <div className="savings-panel flex flex-col gap-5">
      <section className="portfolio-summary portfolio-summary-four surface" aria-label="Savings summary">
        <MetricCard label="Current Balance" value={formatMoney(summary.balance)} detail="As of the latest import or sync" icon={Landmark} tone="green" />
        <MetricCard
          label="Saved This Month"
          value={<span className={net < 0 ? "savings-negative" : undefined}>{net < 0 ? "−" : ""}{formatMoney(Math.abs(net))}</span>}
          detail={`${thisMonthName}: ${formatMoney(summary.thisMonth.deposits)} in, ${formatMoney(summary.thisMonth.withdrawals)} out`}
          icon={PiggyBank}
          tone="green"
        />
        <MetricCard
          label="Interest Earned"
          value={formatMoney(summary.interestYearToDate)}
          detail={`This year · ${formatMoney(summary.interestThisMonth)} this month · ${formatMoney(summary.interestLast12Months)} last 12 months`}
          icon={TrendingUp}
          tone="amber"
        />
        <MetricCard
          label="Estimated APY"
          value={summary.estimatedApy === null ? "—" : `${summary.estimatedApy.toFixed(2)}%`}
          detail={summary.estimatedApy === null
            ? "Appears once interest has been paid"
            : `From interest paid over ${summary.apyMonths} month${summary.apyMonths === 1 ? "" : "s"}; your bank's quoted rate may differ`}
          icon={Percent}
          tone="slate"
        />
      </section>

      <section className="surface p-5" aria-labelledby="savings-chart-title">
        <h2 id="savings-chart-title" className="text-base font-semibold text-ink-900">Balance over the last 12 months</h2>
        <p className="text-sm text-ink-500">Month-end balance. Hover over a month for its deposits and interest.</p>
        <div className="savings-chart mt-4 h-72">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="savingsBalanceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={BALANCE_COLOR} stopOpacity={0.3} />
                  <stop offset="95%" stopColor={BALANCE_COLOR} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={chartTheme.grid} vertical={false} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={axis.xTickGap} tick={{ fill: chartTheme.axis, fontSize: axis.fontSize }} />
              <YAxis
                width={axis.compact ? 40 : 64}
                domain={balanceDomain}
                tickFormatter={chartMoneyAxisFormatter(balanceDomain)}
                tickLine={false}
                axisLine={false}
                tick={{ fill: chartTheme.axis, fontSize: axis.fontSize }}
              />
              <Tooltip content={<SavingsMonthTooltip />} cursor={{ stroke: chartTheme.grid }} />
              <Area
                type="monotone"
                dataKey="balance"
                name="Balance"
                stroke={BALANCE_COLOR}
                strokeWidth={2}
                fill="url(#savingsBalanceFill)"
                dot={{ r: 3, fill: BALANCE_COLOR, strokeWidth: 0 }}
                activeDot={{ r: 5 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="surface overflow-hidden" aria-labelledby="savings-activity-title">
        <div className="border-b border-ink-200 px-5 py-4">
          <h2 id="savings-activity-title" className="text-base font-semibold text-ink-900">Recent activity</h2>
          <p className="text-sm text-ink-500">The latest {recent.length} deposits, withdrawals and interest payments</p>
        </div>
        {recent.length ? (
          <ul className="savings-activity">
            {recent.map((transaction) => {
              const kind = savingsEntryKind(transaction);
              const Icon = KIND_ICON[kind];
              return (
                <li key={transaction.id}>
                  <span className={`savings-kind savings-kind-${kind}`}><Icon size={14} aria-hidden="true" />{KIND_LABEL[kind]}</span>
                  <span className="savings-activity-main">
                    <span className="savings-activity-description">{transaction.description}</span>
                    <small>{formatDate(transaction.trade_date)}</small>
                  </span>
                  <strong className={`tabular-nums ${transaction.amount.amount < 0 ? "savings-negative" : "savings-positive"}`}>
                    {transaction.amount.amount < 0 ? "−" : "+"}{formatMoney(Math.abs(transaction.amount.amount))}
                  </strong>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-5 py-8 text-center text-sm text-ink-500">No savings activity yet.</p>
        )}
      </section>
    </div>
  );
}
