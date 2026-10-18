import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronRight, HelpCircle, List, ReceiptText } from "lucide-react";
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart as RechartsPieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import type { Transaction, CheckingStatement } from "../types/portfolio";
import { formatMonthLabel, getCalendarMonthRange, type ActivityPeriod } from "../lib/activityPeriods";
import { formatDate, formatMoney } from "../lib/format";

type CheckingActivityPanelProps = {
  transactions: Transaction[];
  accountLabel: string | null;
  currentBalance: number;
  periodLabel: string;
  activityPeriod: ActivityPeriod;
  selectedMonth: string | null;
  onSelectMonth: (monthId: string) => void;
  statements: CheckingStatement[];
  selectedStatementId: string | null;
  onSelectStatement: (statementId: string | null) => void;
};

const CATEGORY_LABELS: Record<string, string> = {
  groceries: "Groceries",
  gas: "Gas",
  eating_out: "Food & drink",
  retail: "Shopping",
  travel: "Travel",
  bills_utilities: "Bills & utilities",
  housing: "Housing",
  healthcare: "Health & wellness",
  entertainment: "Entertainment",
  fitness: "Fitness",
  automotive: "Automotive",
  transfer: "Transfers",
  zelle: "Zelle",
  cash_withdrawal: "Cash withdrawal",
  taxes: "Taxes",
  income: "Income",
  refund: "Refund",
  credit: "Credit",
  other: "Personal"
};

const CATEGORY_NUMERIC_COL = "-translate-x-[30px] transform";

const CATEGORY_TABLE_COLGROUP = (
  <colgroup>
    <col className="w-8" />
    <col />
    <col className="w-[7.25rem]" />
    <col className="w-14" />
  </colgroup>
);

const CATEGORY_COLORS = [
  "#00d4ff",
  "#00ffa3",
  "#ff8c00",
  "#a855f7",
  "#ff3366",
  "#38bdf8",
  "#66e5ff",
  "#14b8a6",
  "#f472b6",
  "#eab308",
  "#818cf8",
  "#22d3ee"
];

export function CheckingActivityPanel({
  transactions,
  accountLabel,
  currentBalance,
  periodLabel,
  activityPeriod,
  selectedMonth,
  onSelectMonth,
  statements,
  selectedStatementId,
  onSelectStatement
}: CheckingActivityPanelProps) {
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set());

  const selectedStatement = useMemo(
    () => statements.find((statement) => statement.id === selectedStatementId) ?? null,
    [selectedStatementId, statements]
  );

  const isMonthlyView = activityPeriod === "monthly";
  const allActivityTransactions = transactions;

  const statementForMonth = useMemo(
    () => (selectedMonth ? findStatementForMonth(statements, selectedMonth) : null),
    [selectedMonth, statements]
  );

  const reconciliationTransactions = useMemo(() => {
    if (!selectedStatement) {
      return [];
    }
    return transactions.filter(
      (transaction) =>
        transaction.trade_date >= selectedStatement.period_start &&
        transaction.trade_date <= selectedStatement.period_end
    );
  }, [selectedStatement, transactions]);

  const detailSource = useMemo(() => {
    if (isMonthlyView && selectedMonth && statementForMonth) {
      return transactions.filter(
        (transaction) =>
          transaction.trade_date >= statementForMonth.period_start &&
          transaction.trade_date <= statementForMonth.period_end
      );
    }
    if (isMonthlyView && selectedMonth) {
      return transactions.filter((transaction) => transaction.trade_date.startsWith(selectedMonth));
    }
    if (selectedStatement) {
      return reconciliationTransactions;
    }
    return transactions;
  }, [
    isMonthlyView,
    reconciliationTransactions,
    selectedMonth,
    selectedStatement,
    statementForMonth,
    transactions
  ]);

  const visibleTransactions = detailSource;
  const activityTransactions = visibleTransactions;

  const statementTransactionNet = useMemo(
    () => reconciliationTransactions.reduce((sum, transaction) => sum + transaction.amount.amount, 0),
    [reconciliationTransactions]
  );
  const statementOutflows = useMemo(
    () =>
      reconciliationTransactions.reduce(
        (sum, transaction) => sum + (transaction.amount.amount < 0 ? Math.abs(transaction.amount.amount) : 0),
        0
      ),
    [reconciliationTransactions]
  );
  const statementInflows = useMemo(
    () =>
      reconciliationTransactions.reduce(
        (sum, transaction) => sum + (transaction.amount.amount > 0 ? transaction.amount.amount : 0),
        0
      ),
    [reconciliationTransactions]
  );

  const categoryKeys = useMemo(
    () => [...new Set(activityTransactions.map((transaction) => transaction.category ?? "other"))].sort(),
    [activityTransactions]
  );

  useEffect(() => {
    setSelectedCategories(new Set(categoryKeys));
  }, [categoryKeys.join("|")]);

  const filteredActivityTransactions = activityTransactions.filter((transaction) =>
    selectedCategories.has(transaction.category ?? "other")
  );
  const activityNetTotal = filteredActivityTransactions.reduce(
    (sum, transaction) => sum + transaction.amount.amount,
    0
  );
  const categoryOutflowTotal = filteredActivityTransactions.reduce(
    (sum, transaction) =>
      sum + (transaction.amount.amount < 0 ? Math.abs(transaction.amount.amount) : 0),
    0
  );
  const monthlySpending = buildMonthlyActivity(allActivityTransactions, statements, selectedMonth, isMonthlyView);
  const fullActivityTotal = activityTransactions.reduce(
    (sum, transaction) =>
      sum + (transaction.amount.amount < 0 ? Math.abs(transaction.amount.amount) : 0),
    0
  );
  const categoryRows = buildCategoryRows(activityTransactions, fullActivityTotal);
  const chartCategoryRows = buildCategoryRows(filteredActivityTransactions, categoryOutflowTotal);
  const allCategoriesSelected =
    categoryKeys.length > 0 && categoryKeys.every((key) => selectedCategories.has(key));

  const titlePrefix =
    isMonthlyView && statementForMonth
      ? formatStatementPeriod(statementForMonth.period_start, statementForMonth.period_end)
      : isMonthlyView && selectedMonth
        ? periodLabel
        : selectedStatement
          ? formatStatementPeriod(selectedStatement.period_start, selectedStatement.period_end)
          : periodLabel || "Selected period";
  const spendingHeading = `${titlePrefix} activity`;
  const headlineAmount = Math.abs(activityNetTotal);
  const headlineLabel =
    activityNetTotal < 0 ? "Net spending" : activityNetTotal > 0 ? "Net income" : "Net change";
  const headlineDetail =
    isMonthlyView && statementForMonth
      ? `${activityTransactions.length} PDF transactions; signed total matches statement net`
      : isMonthlyView && selectedMonth
        ? `Transactions in ${periodLabel}`
        : isMonthlyView
          ? "Click a month in the chart to drill down"
          : `Activity in ${titlePrefix}`;

  const handleMonthSelect = (monthId: string) => {
    onSelectMonth(monthId);
    const matchingStatement = findStatementForMonth(statements, monthId);
    if (matchingStatement) {
      onSelectStatement(matchingStatement.id);
    }
  };

  const toggleCategory = (category: string) => {
    setSelectedCategories((previous) => {
      const next = new Set(previous);
      if (next.has(category)) {
        next.delete(category);
      } else {
        next.add(category);
      }
      return next;
    });
  };

  const toggleSelectAllCategories = () => {
    setSelectedCategories(allCategoriesSelected ? new Set() : new Set(categoryKeys));
  };

  useEffect(() => {
    if (expandedCategory && !categoryRows.some((row) => row.category === expandedCategory)) {
      setExpandedCategory(null);
    }
  }, [categoryRows, expandedCategory]);

  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-center justify-between gap-3 border border-ink-200 bg-white px-4 py-3" >
        <div className="min-w-0">
          <div className="text-sm font-semibold text-ink-900">{accountLabel ?? "Chase Checking"}</div>
          <div className="text-xs text-ink-500">Current balance {formatMoney(currentBalance)}</div>
        </div>
      </section>

      {statements.length ? (
        <section className="surface p-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-ink-900">Statement reconciliation</h2>
              <p className="mt-1 text-sm text-ink-500">
                Compare imported activity to the beginning and ending balances from each PDF.
              </p>
            </div>
            <label className="flex min-w-[280px] flex-col gap-1 text-sm">
              <span className="font-medium text-ink-700">Statement period</span>
              <select
                className="border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900"
                value={selectedStatementId ?? ""}
                onChange={(event) => onSelectStatement(event.target.value || null)}
              >
                <option value="">All activity</option>
                {statements.map((statement) => (
                  <option key={statement.id} value={statement.id}>
                    {formatStatementPeriod(statement.period_start, statement.period_end)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {selectedStatement ? (
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <ReconciliationMetric label="Beginning balance" value={selectedStatement.beginning_balance} />
              <ReconciliationMetric label="Ending balance" value={selectedStatement.ending_balance} />
              <ReconciliationMetric label="Net spending" value={selectedStatement.net_spending} />
              <ReconciliationMetric
                label="Imported transaction net"
                value={statementTransactionNet}
                detail={
                  Math.abs(statementTransactionNet - selectedStatement.balance_change) < 0.01
                    ? "Matches PDF balance change"
                    : "Does not match PDF balance change"
                }
                tone={
                  Math.abs(statementTransactionNet - selectedStatement.balance_change) < 0.01
                    ? "good"
                    : "bad"
                }
              />
            </div>
          ) : (
            <p className="mt-4 text-sm text-ink-500">
              Select a statement to compare imported activity against the PDF beginning and ending balances.
            </p>
          )}

          {selectedStatement ? (
            <div className="mt-4 flex flex-wrap gap-4 text-sm text-ink-600">
              <span>Outflows {formatMoney({ amount: statementOutflows, currency: "USD" })}</span>
              <span>Inflows {formatMoney({ amount: statementInflows, currency: "USD" })}</span>
              <span>
                {selectedStatement.reconciled && Math.abs(statementTransactionNet - selectedStatement.balance_change) < 0.01
                  ? "Reconciled with PDF"
                  : "Reconciliation mismatch"}
              </span>
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="grid grid-cols-[minmax(322px,0.92fr)_minmax(0,2.08fr)] gap-4">
        <section className="surface p-4">
          <h2 className="text-base font-semibold text-ink-900">{spendingHeading}</h2>
          <div className="mt-5">
            <div className="text-4xl font-medium tracking-normal text-ink-900">
              {formatMoney({ amount: headlineAmount, currency: "USD" })}
            </div>
            <div className="mt-1 text-sm text-ink-700">{headlineLabel}</div>
            <div className="mt-1 text-xs text-ink-500">{headlineDetail}</div>
          </div>
          <div
            className="month-spending-chart mt-8 h-[331px]"
            onMouseDown={(event) => {
              // Keep bar clicks working without moving focus to the chart SVG (orange focus ring).
              event.preventDefault();
            }}
          >
            {monthlySpending.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  accessibilityLayer={false}
                  data={monthlySpending}
                  margin={{ top: 16, right: 6, bottom: 0, left: 0 }}
                >
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={{ stroke: "rgba(0, 212, 255, 0.25)" }}
                    tick={{ fill: "#7a9bb5", fontSize: 12 }}
                  />
                  <YAxis
                    orientation="right"
                    tickLine={false}
                    axisLine={false}
                    tick={{ fill: "#7a9bb5", fontSize: 12 }}
                    tickFormatter={(value) => compactMoney(Number(value))}
                  />
                  <Tooltip
                    cursor={false}
                    formatter={(value) => formatMoney(Number(value))}
                    labelFormatter={(_, payload) => {
                      const fullLabel = payload?.[0]?.payload?.fullLabel;
                      return fullLabel ? String(fullLabel) : "";
                    }}
                  />
                  <Bar
                    dataKey="amount"
                    radius={[0, 0, 0, 0]}
                    activeBar={false}
                    cursor={isMonthlyView ? "pointer" : "default"}
                    onClick={
                      isMonthlyView
                        ? (entry) => {
                            const monthId = entry?.payload?.id;
                            if (typeof monthId === "string") {
                              handleMonthSelect(monthId);
                            }
                          }
                        : undefined
                    }
                  >
                    {monthlySpending.map((entry) => (
                      <Cell
                        key={entry.id}
                        fill={entry.selected ? "#00d4ff" : "rgba(0, 212, 255, 0.45)"}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-ink-500">
                No monthly spending data yet.
              </div>
            )}
          </div>
          {isMonthlyView ? (
            <p className="mt-3 text-xs text-ink-500">Click a month to view its spending breakdown.</p>
          ) : null}
          <div className="mt-5 flex items-center justify-between text-sm">
            <div className="flex items-center gap-2 font-medium text-blue-700">
              <span className="h-2.5 w-2.5 bg-blue-700" />
              Activity
              <ChevronRight size={16} aria-hidden="true" />
            </div>
            <div className="tabular-nums text-ink-900">{formatMoney({ amount: categoryOutflowTotal, currency: "USD" })}</div>
          </div>
          <div className="mt-5 flex items-center justify-between text-sm">
            <div className="font-semibold text-ink-900">Average monthly activity</div>
            <div className="tabular-nums text-ink-900">{formatMoney(averageMonthlySpending(monthlySpending))}</div>
          </div>
          <div className="mt-12 flex items-center justify-between text-blue-700">
            <HelpCircle size={18} aria-hidden="true" />
            <button className="flex items-center gap-2 text-sm font-semibold">
              <List size={16} aria-hidden="true" />
              See chart as table
            </button>
          </div>
        </section>

        <section className="surface p-4">
          <h2 className="text-base font-semibold text-ink-900">{titlePrefix} activity by category</h2>
          <div className="mt-5 grid grid-cols-[minmax(0,1fr)_300px] gap-3 overflow-visible">
            <div className="min-w-0 overflow-visible pr-2">
              <table className="w-full table-fixed text-sm">
                {CATEGORY_TABLE_COLGROUP}
                <thead>
                  <tr className="border-b-2 border-ink-400 text-left text-sm font-semibold text-ink-900">
                    <th className="sr-only pb-2">Include</th>
                    <th className="pb-2 pr-3">Category</th>
                    <th className={`pb-2 text-right ${CATEGORY_NUMERIC_COL}`}>Amount spent</th>
                    <th className={`pb-2 text-right ${CATEGORY_NUMERIC_COL}`}>Percent of total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-200">
                  <tr>
                    <td className="py-2" />
                    <td className="py-2 pr-3">
                      <button
                        type="button"
                        className="secondary-button h-9 w-fit px-3 text-xs"
                        onClick={toggleSelectAllCategories}
                        disabled={categoryRows.length === 0}
                      >
                        {allCategoriesSelected ? "Deselect all" : "Select all"}
                      </button>
                    </td>
                    <td className={`py-2 ${CATEGORY_NUMERIC_COL}`} />
                    <td className={`py-2 ${CATEGORY_NUMERIC_COL}`} />
                  </tr>
                  {categoryRows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-sm text-ink-500">
                        No spending in this statement selection.
                      </td>
                    </tr>
                  ) : (
                    categoryRows.map((row, index) => {
                      const expanded = expandedCategory === row.category;
                      const isSelected = selectedCategories.has(row.category);
                      const chartIndex = chartCategoryRows.findIndex((entry) => entry.category === row.category);
                      return (
                        <Fragment key={row.category}>
                          <tr className={`transition ${isSelected ? "" : "opacity-60"}`}>
                            <td className="py-3 align-top">
                              <div className="flex justify-center pt-0.5">
                                <input
                                  type="checkbox"
                                  className="h-4 w-4 accent-primary-700"
                                  checked={isSelected}
                                  onChange={() => toggleCategory(row.category)}
                                  aria-label={`Include ${row.label} in charts`}
                                />
                              </div>
                            </td>
                            <td className="min-w-0 py-3 pr-3 align-top">
                              <button
                                type="button"
                                className="flex w-full min-w-0 items-start gap-2 text-left font-semibold text-blue-700 transition hover:text-primary-800"
                                onClick={() => setExpandedCategory(expanded ? null : row.category)}
                                aria-expanded={expanded}
                              >
                                <span
                                  className="mt-1.5 h-2.5 w-2.5 shrink-0"
                                  style={{
                                    backgroundColor:
                                      chartIndex >= 0
                                        ? CATEGORY_COLORS[chartIndex % CATEGORY_COLORS.length]
                                        : CATEGORY_COLORS[index % CATEGORY_COLORS.length]
                                  }}
                                />
                                <span className="min-w-0 break-words">{row.label}</span>
                                <ChevronRight
                                  size={17}
                                  className={`mt-0.5 shrink-0 transition ${expanded ? "rotate-90" : ""}`}
                                  aria-hidden="true"
                                />
                              </button>
                            </td>
                            <td
                              className={`whitespace-nowrap py-3 text-right align-top tabular-nums text-ink-900 ${CATEGORY_NUMERIC_COL}`}
                            >
                              {formatMoney(row.amount)}
                            </td>
                            <td
                              className={`whitespace-nowrap py-3 text-right align-top tabular-nums text-ink-900 ${CATEGORY_NUMERIC_COL}`}
                            >
                            {isSelected && categoryOutflowTotal > 0
                              ? formatCategoryPercent((row.amount / categoryOutflowTotal) * 100)
                              : "—"}
                            </td>
                          </tr>
                          {expanded ? (
                            <tr>
                              <td colSpan={4} className="border-t border-ink-100 bg-ink-50/70 px-3 py-2">
                                <div className="max-h-80 overflow-y-auto">
                                  {row.transactions.map((transaction) => (
                                    <div
                                      key={transaction.id}
                                      className="grid grid-cols-[92px_minmax(0,1fr)_120px] items-start gap-3 border-b border-ink-100 py-2 text-xs last:border-b-0"
                                    >
                                      <div className="text-ink-500">{formatDate(transaction.trade_date)}</div>
                                      <div className="min-w-0">
                                        <div className="break-words font-medium text-ink-800">
                                          {transaction.description}
                                        </div>
                                        <div className="mt-0.5 capitalize text-ink-500">
                                          {transaction.transaction_type.split("_").join(" ")}
                                        </div>
                                      </div>
                                  <div
                                    className={`text-right tabular-nums font-semibold ${
                                      transaction.amount.amount < 0 ? "text-rose-700" : "text-primary-700"
                                    }`}
                                  >
                                    {formatMoney(transaction.amount)}
                                  </div>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="relative h-80 w-[300px] shrink-0 overflow-visible">
              {chartCategoryRows.length ? (
                <>
                  <ResponsiveContainer width="100%" height="100%">
                    <RechartsPieChart margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
                      <Pie
                        data={chartCategoryRows}
                        dataKey="amount"
                        nameKey="label"
                        innerRadius={88}
                        outerRadius={128}
                        paddingAngle={0}
                        cornerRadius={0}
                        stroke="none"
                      >
                        {chartCategoryRows.map((row, index) => (
                          <Cell
                            key={row.category}
                            fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]}
                            stroke="none"
                          />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value) => formatMoney(Number(value))} />
                    </RechartsPieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center">
                    <div>
                      <div className="font-semibold text-ink-900">Total</div>
                      <div className="tabular-nums text-ink-900">{formatMoney({ amount: categoryOutflowTotal, currency: "USD" })}</div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-ink-500">
                  Select at least one category to view the chart.
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      <section className="surface overflow-hidden">
        <div className="border-b border-ink-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <ReceiptText size={18} className="text-primary-700" aria-hidden="true" />
            <h2 className="text-base font-semibold text-ink-900">Checking activity</h2>
          </div>
          <p className="text-sm text-ink-500">Transactions for {titlePrefix}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full table-fixed text-left text-sm">
            <thead className="bg-ink-50 text-xs uppercase tracking-wide text-ink-500">
              <tr>
                <th className="w-32 px-5 py-3 font-semibold">Date</th>
                <th className="w-48 px-5 py-3 font-semibold">Category</th>
                <th className="w-96 px-5 py-3 font-semibold">Description</th>
                <th className="w-36 px-5 py-3 font-semibold">Type</th>
                <th className="w-36 px-5 py-3 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {visibleTransactions.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-ink-500">
                    No checking activity in this selection.
                  </td>
                </tr>
              ) : (
                visibleTransactions.map((transaction) => (
                  <tr key={transaction.id} className="bg-white transition hover:bg-primary-50/50">
                    <td className="px-5 py-4 text-ink-700">{formatDate(transaction.trade_date)}</td>
                    <td className="px-5 py-4">
                      <span className="border border-ink-200 bg-ink-50 px-2 py-0.5 text-xs font-semibold text-ink-700">
                        {CATEGORY_LABELS[transaction.category ?? "other"] ?? "Personal"}
                      </span>
                    </td>
                    <td className="px-5 py-4">
                      <div className="break-words text-ink-800">{transaction.description}</div>
                      <div className="text-xs text-ink-500">{transaction.account_name}</div>
                    </td>
                    <td className="px-5 py-4 capitalize text-ink-600">
                      {transaction.transaction_type.split("_").join(" ")}
                    </td>
                    <td
                      className={`px-5 py-4 text-right tabular-nums font-semibold ${
                        transaction.amount.amount < 0 ? "text-rose-700" : "text-primary-700"
                      }`}
                    >
                      {formatMoney(transaction.amount)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function formatStatementPeriod(start: string, end: string) {
  const startDate = new Date(`${start}T12:00:00`);
  const endDate = new Date(`${end}T12:00:00`);
  const formatter = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric"
  });
  return `${formatter.format(startDate)} – ${formatter.format(endDate)}`;
}

function ReconciliationMetric({
  label,
  value,
  detail,
  tone = "neutral"
}: {
  label: string;
  value: number;
  detail?: string;
  tone?: "neutral" | "good" | "bad";
}) {
  const toneClass =
    tone === "good" ? "text-primary-700" : tone === "bad" ? "text-rose-700" : "text-ink-900";
  return (
    <div className="border border-ink-200 bg-ink-50/70 px-4 py-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-ink-500">{label}</div>
      <div className={`mt-1 text-lg font-semibold tabular-nums ${toneClass}`}>
        {formatMoney({ amount: value, currency: "USD" })}
      </div>
      {detail ? <div className="mt-1 text-xs text-ink-500">{detail}</div> : null}
    </div>
  );
}

function findStatementForMonth(statements: CheckingStatement[], monthId: string) {
  return (
    statements.find((statement) => statement.period_end.startsWith(monthId)) ??
    statements.find((statement) => {
      const { startDate, endDate } = getCalendarMonthRange(monthId);
      return startDate <= statement.period_end && endDate >= statement.period_start;
    }) ??
    null
  );
}

function buildMonthlyActivity(
  transactions: Transaction[],
  statements: CheckingStatement[],
  selectedMonth: string | null,
  highlightSelection: boolean
) {
  const monthKeys = new Set<string>();
  for (const transaction of transactions) {
    monthKeys.add(transaction.trade_date.slice(0, 7));
  }
  for (const statement of statements) {
    monthKeys.add(statement.period_end.slice(0, 7));
  }

  return [...monthKeys]
    .sort((left, right) => left.localeCompare(right))
    .map((key) => {
      const statement = statements.find((item) => item.period_end.startsWith(key));
      const signedMonthTotal = transactions
        .filter((transaction) => transaction.trade_date.startsWith(key))
        .reduce((sum, transaction) => sum + transaction.amount.amount, 0);
      const amount = statement ? statement.net_spending : -signedMonthTotal;
      const date = new Date(`${key}-02T00:00:00`);
      return {
        id: key,
        label: new Intl.DateTimeFormat("en-US", { month: "short" }).format(date),
        fullLabel: statement
          ? formatStatementPeriod(statement.period_start, statement.period_end)
          : formatMonthLabel(key),
        amount,
        selected: highlightSelection && selectedMonth === key
      };
    });
}

function buildCategoryRows(transactions: Transaction[], activityTotal: number) {
  const grouped = new Map<string, Transaction[]>();
  for (const transaction of transactions) {
    const key = transaction.category ?? "other";
    const categoryTransactions = grouped.get(key) ?? [];
    categoryTransactions.push(transaction);
    grouped.set(key, categoryTransactions);
  }

  return [...grouped.entries()]
    .map(([category, categoryTransactions]) => {
      const sortedTransactions = [...categoryTransactions].sort((left, right) =>
        right.trade_date.localeCompare(left.trade_date)
      );
      const amount = sortedTransactions.reduce(
        (sum, transaction) => sum + Math.abs(transaction.amount.amount),
        0
      );
      return {
        category,
        label: CATEGORY_LABELS[category] ?? "Personal",
        amount,
        percent: activityTotal > 0 ? (amount / activityTotal) * 100 : 0,
        transactions: sortedTransactions
      };
    })
    .sort((left, right) => right.amount - left.amount);
}

function averageMonthlySpending(monthlySpending: { amount: number }[]) {
  if (!monthlySpending.length) return 0;
  return monthlySpending.reduce((sum, item) => sum + item.amount, 0) / monthlySpending.length;
}

function compactMoney(value: number) {
  if (Math.abs(value) >= 1000) return `${Math.round(value / 1000)}k`;
  return String(value);
}

function formatCategoryPercent(value: number) {
  if (value < 1 && value > 0) return `${value.toFixed(1)}%`;
  return `${Math.round(value)}%`;
}
