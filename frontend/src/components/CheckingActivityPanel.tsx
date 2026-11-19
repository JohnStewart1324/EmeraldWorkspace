import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Plus, ReceiptText, Trash2 } from "lucide-react";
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
import { formatMonthLabel, formatStatementPeriod, getCalendarMonthRange, quarterKeyForMonth, type ActivityDateRange, type ActivityPeriod } from "../lib/activityPeriods";
import { formatDate, formatMoney } from "../lib/format";
import { categorySpending, compareTransactionsNewestFirst, resolvedCheckingCategory, selectCheckingActivity } from "../lib/checkingActivity";
import { SHARED_EXPENSE_CATEGORIES } from "../lib/categoryConfig";
import { chartTheme } from "../lib/theme";
import { chartAxisProps, useCompactLayout } from "../lib/useCompactLayout";

type CheckingActivityPanelProps = {
  accountId?: string | null;
  transactions: Transaction[];
  currentBalance: number;
  periodLabel: string;
  activityPeriod: ActivityPeriod;
  selectedMonth: string | null;
  onSelectMonth: (monthId: string) => void;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
  selectedQuarter: string | null;
  onSelectQuarter: (quarter: string) => void;
  selectedYear: string | null;
  onSelectYear: (year: string) => void;
  statements: CheckingStatement[];
  selectedStatementId: string | null;
  onSelectStatement: (statementId: string | null) => void;
  periodSelector?: ReactNode;
  customRange?: ActivityDateRange | null;
  reconciliationPanel?: ReactNode;
  showTransactions?: boolean;
  showAnalysis?: boolean;
  showSpendingChart?: boolean;
  accountKind?: "checking" | "credit_card" | "liability";
  exactStatementPeriod?: boolean;
  onCategorizeTransaction?: (transactionId: string, category: string) => Promise<{
    merchant: string;
    category: string;
    updated_transactions: number;
  }>;
};

const CATEGORY_LABELS: Record<string, string> = {
  groceries: "Groceries",
  gas: "Gas",
  eating_out: "Food & drink",
  retail: "Shopping",
  travel: "Travel",
  bills_utilities: "Bills & utilities",
  housing: "Housing",
  rent: "Rent",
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
for (const category of SHARED_EXPENSE_CATEGORIES) CATEGORY_LABELS[category.id] = category.name;

// Keep numeric columns in their own space. A translate here made amounts overlap
// the category column when the activity panel was narrower than the chart.
const CATEGORY_NUMERIC_COL = "";

const CATEGORY_TABLE_COLGROUP = (
  // Phones: narrower number columns and no Items column (its count shows under
  // the category name), so category names keep enough room to stay whole.
  <colgroup>
    <col className="w-7 sm:w-8" />
    <col />
    <col className="w-[5.25rem] sm:w-[7.25rem]" />
    <col className="w-0 sm:w-14" />
    <col className="w-12 sm:w-14" />
  </colgroup>
);

// Keep colors tied to a category rather than its position in a sorted list. That
// way groceries, housing, and so on do not change color when a category is filtered.
const CATEGORY_COLORS: Record<string, string> = {
  transfer: "#5d91e8",
  other: "#a980d4",
  housing: "#d4934b",
  rent: "#c78b5a",
  groceries: "#56b987",
  travel: "#43b7c8",
  taxes: "#d86676",
  gas: "#e0ad45",
  eating_out: "#f17b62",
  retail: "#9b78d3",
  entertainment: "#d574a7",
  zelle: "#7779d9",
  fitness: "#75bc7e",
  cash_withdrawal: "#a89879",
  healthcare: "#e46c76",
  automotive: "#6e9bd6",
  bills_utilities: "#c6a354",
  income: "#57b98b",
  refund: "#54bfc1",
  credit: "#7797d8"
};
const FALLBACK_CATEGORY_COLORS = chartTheme.categories;
const INITIAL_TRANSACTION_COUNT = 5;
const TRANSACTION_PAGE_SIZE = 30;
function categoryColor(category: string, index = 0) {
  return CATEGORY_COLORS[category] ?? FALLBACK_CATEGORY_COLORS[index % FALLBACK_CATEGORY_COLORS.length];
}

export function CheckingActivityPanel({
  accountId = null,
  transactions,
  currentBalance,
  periodLabel,
  activityPeriod,
  selectedMonth,
  onSelectMonth,
  selectedDate,
  onSelectDate,
  selectedQuarter,
  onSelectQuarter,
  selectedYear,
  onSelectYear,
  statements,
  selectedStatementId,
  onSelectStatement,
  periodSelector,
  customRange = null,
  reconciliationPanel,
  showTransactions = false,
  showAnalysis = true,
  showSpendingChart = true,
  accountKind = "checking",
  exactStatementPeriod = false,
  onCategorizeTransaction
}: CheckingActivityPanelProps) {
  const customCategoryStorageKey = "midas.shared.customCategories";
  const [customCategories, setCustomCategories] = useState<string[]>([]);
  const axis = chartAxisProps(useCompactLayout());
  const [customCategoryDraft, setCustomCategoryDraft] = useState("");
  const [customCategoryEditorOpen, setCustomCategoryEditorOpen] = useState(false);
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set());
  const [visibleTransactionCount, setVisibleTransactionCount] = useState(INITIAL_TRANSACTION_COUNT);
  const [draggedTransaction, setDraggedTransaction] = useState<Transaction | null>(null);
  const [categoryUpdateMessage, setCategoryUpdateMessage] = useState<string | null>(null);
  const [updatingCategory, setUpdatingCategory] = useState(false);
  const [transactionSearch, setTransactionSearch] = useState("");

  useEffect(() => {
    try {
      const keys = [customCategoryStorageKey];
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index);
        if (key?.startsWith("midas.checking.customCategories.")) keys.push(key);
      }
      const categories = keys.flatMap((key) => {
        try {
          const stored = JSON.parse(localStorage.getItem(key) ?? "[]");
          return Array.isArray(stored) ? stored.filter((value): value is string => typeof value === "string" && value.trim().length > 0) : [];
        } catch {
          return [];
        }
      });
      setCustomCategories([...new Set(categories)]);
    } catch {
      setCustomCategories([]);
    }
  }, [customCategoryStorageKey]);

  const saveCustomCategories = (categories: string[]) => {
    setCustomCategories(categories);
    if (customCategoryStorageKey) localStorage.setItem(customCategoryStorageKey, JSON.stringify(categories));
  };

  const addCustomCategory = () => {
    const category = customCategoryDraft.trim().replace(/\s+/g, " ");
    if (!category || category.length > 80 || customCategories.some((item) => item.toLowerCase() === category.toLowerCase())) return;
    saveCustomCategories([...customCategories, category]);
    setCustomCategoryDraft("");
    setCustomCategoryEditorOpen(false);
  };

  const removeCustomCategory = (category: string) => {
    saveCustomCategories(customCategories.filter((item) => item !== category));
    setSelectedCategories((previous) => {
      const next = new Set(previous);
      next.delete(category);
      return next;
    });
  };

  const selectedStatement = useMemo(
    () => statements.find((statement) => statement.id === selectedStatementId) ?? null,
    [selectedStatementId, statements]
  );

  const isMonthlyView = activityPeriod === "monthly";

  const detailSource = useMemo(() => {
    return selectCheckingActivity(transactions, selectedStatement, activityPeriod, selectedMonth, selectedDate, customRange, exactStatementPeriod);
  }, [
    activityPeriod,
    selectedDate,
    customRange,
    selectedMonth,
    selectedStatement,
    transactions,
    exactStatementPeriod
  ]);

  const visibleTransactions = detailSource;
  const activityTransactions = visibleTransactions;
  const searchedActivityTransactions = useMemo(() => {
    const query = transactionSearch.trim().toLowerCase();
    if (!query) return activityTransactions;
    return activityTransactions.filter((transaction) => {
      const category = resolvedCheckingCategory(transaction);
      return `${transaction.description} ${transaction.transaction_type} ${category}`
        .toLowerCase()
        .includes(query);
    });
  }, [activityTransactions, transactionSearch]);

  const categoryKeys = useMemo(
    () => [...new Set([
      ...SHARED_EXPENSE_CATEGORIES.map((category) => category.id),
      ...searchedActivityTransactions.filter((transaction) => transaction.amount.amount < 0)
        .map((transaction) => resolvedCheckingCategory(transaction)),
      ...customCategories
    ])].sort(),
    [customCategories, searchedActivityTransactions]
  );

  useEffect(() => {
    setSelectedCategories(new Set(categoryKeys));
  }, [categoryKeys.join("|")]);

  const spendingTransactions = searchedActivityTransactions.filter((transaction) => transaction.amount.amount < 0);
  const incomeTransactions = activityTransactions
    .filter((transaction) => transaction.amount.amount > 0)
    .sort(compareTransactionsNewestFirst);
  const totalIncome = incomeTransactions.reduce(
    (sum, transaction) => sum + transaction.amount.amount,
    0
  );
  const filteredActivityTransactions = spendingTransactions.filter((transaction) =>
    selectedCategories.has(resolvedCheckingCategory(transaction))
  );
  const activityNetTotal = activityTransactions.reduce(
    (sum, transaction) => sum + transaction.amount.amount,
    0
  );
  const categoryOutflowTotal = filteredActivityTransactions.reduce(
    (sum, transaction) =>
      sum + (transaction.amount.amount < 0 ? Math.abs(transaction.amount.amount) : 0),
    0
  );
  const monthlySpending = buildMonthlyActivity(
    isMonthlyView ? transactions : detailSource,
    [],
    selectedMonth,
    isMonthlyView,
    isMonthlyView ? 12 : 0
  );
  const fullActivityTotal = activityTransactions.reduce(
    (sum, transaction) =>
      sum + (transaction.amount.amount < 0 ? Math.abs(transaction.amount.amount) : 0),
    0
  );
  const categoryRows = buildCategoryRows(spendingTransactions, fullActivityTotal, [...SHARED_EXPENSE_CATEGORIES.map((category) => category.id), ...customCategories]);
  const chartCategoryRows = buildCategoryRows(filteredActivityTransactions, categoryOutflowTotal);

  const titlePrefix =
    selectedStatement
      ? formatStatementPeriod(selectedStatement.period_end)
      : isMonthlyView && selectedMonth
        ? periodLabel
        : periodLabel || "All";
  const isCreditCard = accountKind === "credit_card";
  const isLiability = accountKind === "liability";
  const spendingHeading = `${titlePrefix} ${isCreditCard ? "credit card activity" : isLiability ? "liability activity" : "activity"}`;
  const headlineAmount = Math.abs(activityNetTotal);
  const headlineLabel = selectedStatement
    ? activityNetTotal < 0 ? "Net loss" : activityNetTotal > 0 ? "Net gain" : "No net change"
    : activityNetTotal < 0 ? "Net spending" : activityNetTotal > 0 ? "Net income" : "Net change";
  const headlineDetail =
    selectedStatement
      ? `${activityTransactions.length} transactions in the selected statement period`
      : isMonthlyView && selectedMonth
        ? `Transactions in ${periodLabel}`
        : isMonthlyView
          ? "Click a month in the chart to drill down"
          : `Activity in ${titlePrefix}`;

  const handleMonthSelect = (monthId: string) => {
    if (activityPeriod === "quarterly") {
      const quarter = quarterKeyForMonth(monthId);
      if (quarter) onSelectQuarter(quarter);
      return;
    }
    onSelectMonth(monthId);
    if (accountKind !== "credit_card") {
      const matchingStatement = findStatementForMonth(statements, monthId);
      if (matchingStatement) onSelectStatement(matchingStatement.id);
    } else {
      onSelectStatement(null);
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

  const applyDraggedCategory = async (category: string) => {
    if (!draggedTransaction || !onCategorizeTransaction || updatingCategory) return;

    setUpdatingCategory(true);
    setCategoryUpdateMessage(null);
    try {
      const update = await onCategorizeTransaction(draggedTransaction.id, category);
      const label = CATEGORY_LABELS[update.category] ?? update.category;
      setCategoryUpdateMessage(
        `${update.updated_transactions} ${update.updated_transactions === 1 ? "transaction" : "transactions"} for ${update.merchant} moved to ${label}.`
      );
    } catch {
      setCategoryUpdateMessage("The category could not be updated. Please try again.");
    } finally {
      setDraggedTransaction(null);
      setUpdatingCategory(false);
    }
  };

  useEffect(() => {
    if (expandedCategory && !categoryRows.some((row) => row.category === expandedCategory)) {
      setExpandedCategory(null);
    }
  }, [categoryRows, expandedCategory]);

  useEffect(() => {
    setVisibleTransactionCount(INITIAL_TRANSACTION_COUNT);
  }, [activityPeriod, selectedMonth, selectedStatementId]);

  const displayedTransactions = searchedActivityTransactions.slice(0, visibleTransactionCount);

  return (
    <div className="checking-activity-root space-y-5">
      {showAnalysis ? (
        <div className={`checking-activity-content grid gap-4 ${showSpendingChart ? "" : "no-spending-chart"}`}>
        <section className="surface p-4">
          <h2 className="text-base font-semibold text-ink-900">{spendingHeading}</h2>
          <div className="mt-5">
            <div className="text-4xl font-medium tracking-normal text-ink-900">
              {formatMoney({ amount: headlineAmount, currency: "USD" })}
            </div>
            <div className="mt-1 text-sm text-ink-700">{headlineLabel}</div>
            <div className="mt-1 text-xs text-ink-500">{headlineDetail}</div>
          </div>
          {!selectedStatement ? (
            <>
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
                    axisLine={{ stroke: chartTheme.grid }}
                    tick={{ fill: chartTheme.axis, fontSize: 12 }}
                  />
                  <YAxis
                    orientation="right"
                    width={axis.compact ? 40 : 60}
                    tickLine={false}
                    axisLine={false}
                    tick={{ fill: chartTheme.axis, fontSize: axis.fontSize }}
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
                    cursor={isMonthlyView || activityPeriod === "quarterly" ? "pointer" : "default"}
                    onClick={
                      isMonthlyView || activityPeriod === "quarterly"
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
                        fill={entry.selected ? chartTheme.performanceStroke : chartTheme.mutedBar}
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
              <p className="mt-2 text-xs text-ink-500">{isCreditCard ? "Monthly charges history" : isLiability ? "Monthly payment history" : "Monthly net spending history"}</p>
              {isMonthlyView ? (
                <p className="mt-3 text-xs text-ink-500">Click a month to view its spending breakdown.</p>
              ) : null}
            </>
          ) : null}
        </section>

        <section className="surface p-4">
          {periodSelector ? <div className="checking-period-selector">{periodSelector}</div> : null}
          <div className="checking-summary-grid mb-5 items-start gap-3 border-b border-ink-200 pb-5">
            <details className="group border border-primary-500/25 bg-primary-50">
              <summary className="cursor-pointer list-none px-4 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 [&::-webkit-details-marker]:hidden">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold uppercase tracking-wide text-ink-500">{isCreditCard ? "Payments & credits" : isLiability ? "Payments & credits" : "Total income"}</span>
                  <ChevronRight size={18} className="shrink-0 text-primary-700 transition-transform group-open:rotate-90" aria-hidden="true" />
                </div>
                <div className="mt-1 text-2xl font-semibold tabular-nums text-primary-700">{formatMoney(totalIncome)}</div>
                  <p className="mt-1 text-xs text-ink-500">{isCreditCard ? "View payments, refunds, and account credits" : isLiability ? "View payments, refunds, and credits" : "View sources · Includes incoming transfers"}</p>
              </summary>
              <div className="border-t border-primary-500/25 px-4 py-3">
                <p className="mb-2 text-xs font-medium text-ink-500">{isCreditCard ? "Payments and credits" : "Money received"} · {titlePrefix}</p>
                {incomeTransactions.length ? (
                  <ul className="max-h-80 divide-y divide-ink-200 overflow-y-auto" aria-label="Income sources">
                    {incomeTransactions.map((transaction) => (
                      <li key={transaction.id} className="flex items-start justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <div className="break-words text-sm font-medium text-ink-900">{transaction.description}</div>
                          <div className="mt-1 text-xs text-ink-500">
                            {formatDate(transaction.trade_date)} · {CATEGORY_LABELS[resolvedCheckingCategory(transaction)] ?? "Other"}
                          </div>
                        </div>
                        <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums text-primary-700">{formatMoney(transaction.amount)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="py-2 text-sm text-ink-500">{isCreditCard || isLiability ? "No payments or credits during this period." : "No income received during this period."}</p>
                )}
                <div className="mt-2 flex justify-between gap-3 border-t border-ink-200 pt-3 text-sm font-semibold text-ink-900">
                  <span>{incomeTransactions.length} incoming payment{incomeTransactions.length === 1 ? "" : "s"}</span>
                  <span className="tabular-nums">{formatMoney(totalIncome)}</span>
                </div>
              </div>
            </details>
            <div className="border border-ink-200 bg-ink-50 px-4 py-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-ink-500">{isCreditCard ? "Total charges" : isLiability ? "Total activity" : "Total spending"}</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-ink-900">{formatMoney(fullActivityTotal)}</div>
              <p className="mt-1 text-xs text-ink-500">{isCreditCard ? "Purchases and charges during this period." : isLiability ? "Payments and activity during this period." : "All outgoing payments and transfers during this period."}</p>
            </div>
            {reconciliationPanel}
          </div>
          <h2 className="text-base font-semibold text-ink-900">{titlePrefix} {isCreditCard ? "charges" : isLiability ? "activity" : "spending"} by category</h2>
          {onCategorizeTransaction ? (
            <p className="mt-1 min-h-4 max-w-[40rem] text-xs text-primary-800" role="status" aria-live="polite">
              {updatingCategory
                ? "Updating matching transactions…"
                : categoryUpdateMessage ?? "Open a category, then drag a transaction onto another category to recategorize matching merchant activity."}
            </p>
          ) : null}
          <label className="mt-3 block w-full max-w-[40rem]">
            <span className="sr-only">Search transactions</span>
            <input
              type="search"
              value={transactionSearch}
              onChange={(event) => setTransactionSearch(event.target.value)}
              placeholder="Search transactions, merchants, or categories"
              aria-label="Search transactions, merchants, or categories"
              className="w-full border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 placeholder:text-ink-500 focus:border-primary-500 focus:outline-none"
            />
          </label>
          <div className="category-spending-layout mt-5 grid grid-cols-[minmax(0,1fr)_300px] gap-3 overflow-visible">
            <div className="min-w-0 overflow-visible pr-2">
              <table className="w-full table-fixed text-sm">
                {CATEGORY_TABLE_COLGROUP}
                <thead>
                  <tr className="border-b-2 border-ink-400 text-left text-sm font-semibold text-ink-900">
                    <th className="sr-only pb-2">Include</th>
                    <th className="relative pb-2 pr-3">
                      <div className="flex items-center gap-2">
                        <span>Category</span>
                        {onCategorizeTransaction && accountKind === "checking" ? (
                          <button
                            type="button"
                            className="inline-flex h-5 w-5 items-center justify-center rounded-full text-primary-700 transition hover:bg-primary-50 hover:text-primary-900"
                            onClick={() => setCustomCategoryEditorOpen((open) => !open)}
                            aria-label="Add checking category"
                            aria-expanded={customCategoryEditorOpen}
                          >
                            <Plus size={15} aria-hidden="true" />
                          </button>
                        ) : null}
                        {customCategoryEditorOpen && onCategorizeTransaction && accountKind === "checking" ? (
                          <div className="absolute left-20 top-7 z-20 flex items-center gap-1 border border-ink-200 bg-panel p-1.5 shadow-lg">
                            <label className="sr-only" htmlFor={`custom-category-${accountId ?? "account"}`}>New checking category</label>
                            <input
                              id={`custom-category-${accountId ?? "account"}`}
                              value={customCategoryDraft}
                              onChange={(event) => setCustomCategoryDraft(event.target.value)}
                              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addCustomCategory(); } }}
                              maxLength={80}
                              placeholder="New category"
                              className="w-36 border border-ink-200 bg-white px-2 py-1 text-xs font-normal normal-case tracking-normal text-ink-900 placeholder:text-ink-500 focus:border-primary-500 focus:outline-none"
                            />
                            <button type="button" className="command-button h-7 px-2 text-xs" onClick={addCustomCategory} disabled={!customCategoryDraft.trim()}>
                              Add
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </th>
                    <th className={`pb-2 text-right ${CATEGORY_NUMERIC_COL}`}><span className="max-sm:hidden">Amount spent</span><span className="sm:hidden">Spent</span></th>
                    {/* Phones show the item count under the category name instead of in its own column. */}
                    <th className={`pb-2 text-right max-sm:invisible max-sm:overflow-hidden max-sm:p-0 ${CATEGORY_NUMERIC_COL}`}>Items</th>
                    <th className={`pb-2 pl-3 text-right ${CATEGORY_NUMERIC_COL}`}><span className="max-sm:hidden">Percent of total</span><span className="sm:hidden">Share</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-200">
                  {categoryRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-sm text-ink-500">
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
                          <tr
                            className={`transition ${isSelected ? "" : "opacity-60"}`}
                            onDragOver={(event) => {
                              if (!draggedTransaction || draggedTransaction.category === row.category) return;
                              event.preventDefault();
                              event.dataTransfer.dropEffect = "move";
                            }}
                            onDrop={(event) => {
                              if (!draggedTransaction || draggedTransaction.category === row.category) return;
                              event.preventDefault();
                              void applyDraggedCategory(row.category);
                            }}
                          >
                            <td className="py-3 align-top">
                              <div className="flex justify-center pt-0.5">
                                <input
                                  type="checkbox"
                                  className="h-4 w-4 accent-white"
                                  checked={isSelected}
                                  onChange={() => toggleCategory(row.category)}
                                  aria-label={`Include ${row.label} in charts`}
                                />
                              </div>
                            </td>
                            <td
                              className={`min-w-0 py-3 pr-1 align-top transition sm:pr-3 ${
                                draggedTransaction && draggedTransaction.amount.amount < 0 && draggedTransaction.category !== row.category
                                  ? "rounded-sm bg-primary-50 outline outline-1 outline-primary-300"
                                  : ""
                              }`}
                            >
                              <div className="flex min-w-0 items-start gap-2">
                                <button
                                  type="button"
                                  className="flex min-w-0 flex-1 items-start gap-1.5 text-left font-semibold text-ink-900 transition hover:text-primary-800 sm:gap-2"
                                  onClick={() => setExpandedCategory(expanded ? null : row.category)}
                                  aria-expanded={expanded}
                                >
                                  <span
                                    className="mt-1.5 h-2.5 w-2.5 shrink-0"
                                    style={{
                                      backgroundColor:
                                        categoryColor(row.category, chartIndex >= 0 ? chartIndex : index)
                                    }}
                                  />
                                  <span className="min-w-0 break-words">
                                    {row.label}
                                    <span className="block text-xs font-normal text-ink-500 sm:hidden">
                                      {row.transactions.length} {row.transactions.length === 1 ? "item" : "items"}
                                    </span>
                                  </span>
                                  <ChevronRight
                                    size={17}
                                    className={`mt-0.5 shrink-0 transition ${expanded ? "rotate-90" : ""}`}
                                    aria-hidden="true"
                                  />
                                </button>
                                {customCategories.includes(row.category) ? (
                                  <span className="flex shrink-0 items-center gap-1">
                                    <span className="text-[10px] font-normal uppercase tracking-wide text-ink-500">Custom</span>
                                    <button
                                      type="button"
                                      className="text-ink-500 hover:text-rose-700"
                                      onClick={() => removeCustomCategory(row.category)}
                                      aria-label={`Remove custom category ${row.label}`}
                                    >
                                      <Trash2 size={14} aria-hidden="true" />
                                    </button>
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td
                              className={`whitespace-nowrap py-3 text-right align-top tabular-nums text-ink-900 ${CATEGORY_NUMERIC_COL}`}
                            >
                              {formatMoney(row.amount)}
                            </td>
                            <td
                              className={`whitespace-nowrap py-3 text-right align-top tabular-nums text-ink-900 max-sm:invisible max-sm:overflow-hidden max-sm:p-0 ${CATEGORY_NUMERIC_COL}`}
                            >
                              {row.transactions.length}
                            </td>
                            <td
                              className={`whitespace-nowrap py-3 pl-3 text-right align-top tabular-nums text-ink-900 ${CATEGORY_NUMERIC_COL}`}
                            >
                            {isSelected && categoryOutflowTotal > 0
                              ? formatCategoryPercent((row.amount / categoryOutflowTotal) * 100)
                              : "—"}
                            </td>
                          </tr>
                          {expanded ? (
                            <tr>
                              <td colSpan={5} className="border-t border-ink-100 bg-ink-50/70 px-3 py-2">
                                <div className="max-h-80 overflow-y-auto">
                                  {row.transactions.map((transaction) => (
                                    <div
                                      key={transaction.id}
                                      className={`grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 sm:grid-cols-[92px_minmax(0,1fr)_120px] border-b border-ink-100 py-2 text-xs last:border-b-0 ${
                                        onCategorizeTransaction ? "cursor-grab active:cursor-grabbing" : ""
                                      }`}
                                      draggable={Boolean(onCategorizeTransaction)}
                                      onDragStart={(event) => {
                                        if (!onCategorizeTransaction) return;
                                        event.dataTransfer.effectAllowed = "move";
                                        event.dataTransfer.setData("text/plain", transaction.id);
                                        setDraggedTransaction(transaction);
                                        setCategoryUpdateMessage(null);
                                      }}
                                      onDragEnd={() => setDraggedTransaction(null)}
                                      aria-label={
                                        onCategorizeTransaction
                                          ? `Drag ${transaction.description} to another category`
                                          : undefined
                                      }
                                    >
                                      <div className="text-ink-500 max-sm:hidden">{formatDate(transaction.trade_date)}</div>
                                      <div className="min-w-0">
                                        <div className="break-words font-medium text-ink-800">
                                          {transaction.description}
                                        </div>
                                        <div className="mt-0.5 capitalize text-ink-500">
                                          <span className="sm:hidden">{formatDate(transaction.trade_date)} · </span>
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
                            fill={categoryColor(row.category, index)}
                            stroke="none"
                          />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value) => formatMoney(Number(value))} />
                    </RechartsPieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center">
                    <div>
                      <div className="font-semibold text-ink-900">Selected spending</div>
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
      ) : null}

      {showTransactions ? (
      <section className="checking-activity-transactions surface overflow-hidden">
        <div className="border-b border-ink-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <ReceiptText size={18} className="text-primary-700" aria-hidden="true" />
            <h2 className="text-base font-semibold text-ink-900">{isCreditCard ? "Credit card activity" : isLiability ? "Liability activity" : "Checking activity"}</h2>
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
                    No {isCreditCard ? "credit card" : isLiability ? "liability" : "checking"} activity in this selection.
                  </td>
                </tr>
              ) : (
                displayedTransactions.map((transaction) => (
                  <tr key={transaction.id} className="bg-white transition hover:bg-primary-50/50">
                    <td className="px-5 py-4 text-ink-700">{formatDate(transaction.trade_date)}</td>
                    <td className="px-5 py-4">
                      <span className="border border-ink-200 bg-ink-50 px-2 py-0.5 text-xs font-semibold text-ink-700">
                        {CATEGORY_LABELS[resolvedCheckingCategory(transaction)] ?? "Personal"}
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
        {visibleTransactions.length > visibleTransactionCount ? (
          <div className="flex justify-center border-t border-ink-200 px-5 py-3">
            <button
              type="button"
              className="secondary-button h-9"
              onClick={() => setVisibleTransactionCount((current) => current + TRANSACTION_PAGE_SIZE)}
            >
              Show more transactions
            </button>
          </div>
        ) : null}
      </section>
      ) : null}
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

export function buildMonthlyActivity(
  transactions: Transaction[],
  statements: CheckingStatement[],
  selectedMonth: string | null,
  highlightSelection: boolean,
  monthWindow = 0
) {
  const monthKeys = new Set<string>();
  for (const transaction of transactions) {
    monthKeys.add(transaction.trade_date.slice(0, 7));
  }
  for (const statement of statements) {
    monthKeys.add(statement.period_end.slice(0, 7));
  }

  if (monthWindow > 0) {
    const availableKeys = [...monthKeys].sort();
    const current = new Date();
    const currentKey = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, "0")}`;
    // If the imported history ends before the current year, show the latest
    // available twelve-month window instead of an empty current-year chart.
    const latestAvailableKey = availableKeys[availableKeys.length - 1];
    const end = latestAvailableKey && latestAvailableKey > currentKey ? latestAvailableKey : currentKey;
    const [endYear, endMonth] = end.split("-").map(Number);
    const endDate = new Date(endYear, endMonth - 1, 1);
    for (let offset = monthWindow - 1; offset >= 0; offset -= 1) {
      const month = new Date(endDate.getFullYear(), endDate.getMonth() - offset, 1);
      monthKeys.add(`${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`);
    }
  }

  return [...monthKeys]
    .sort((left, right) => left.localeCompare(right))
    .map((key) => {
      const statement = statements.find((item) => item.period_end.startsWith(key));
      const monthTransactions = transactions.filter((transaction) => transaction.trade_date.startsWith(key));
      const signedMonthTotal = monthTransactions.reduce((sum, transaction) => sum + transaction.amount.amount, 0);
      // Positive values are money gained and negative values are money spent.
      // A month's bar is that calendar month's own transactions. A statement
      // usually spans two months (e.g. Oct 16 - Nov 15), so its total is used
      // only when the month has no transactions at all. Statements store the
      // inverse as "net spending", so normalize it to the same convention.
      const amount = monthTransactions.length || !statement ? signedMonthTotal : -statement.net_spending;
      const date = new Date(`${key}-02T00:00:00`);
      return {
        id: key,
        label: new Intl.DateTimeFormat("en-US", { month: "short" }).format(date),
        fullLabel: statement
          ? formatStatementPeriod(statement.period_end)
          : formatMonthLabel(key),
        amount,
        selected: highlightSelection && selectedMonth === key
      };
    });
}

function buildCategoryRows(transactions: Transaction[], activityTotal: number, extraCategories: string[] = []) {
  const spending = categorySpending(transactions);
  const existing = new Set(spending.map(({ category }) => category));
  return [
    ...spending,
    ...extraCategories
      .filter((category) => !existing.has(category))
      .map((category) => ({ category, amount: 0, transactions: [] as Transaction[] }))
  ]
    .map(({ category, amount, transactions: sortedTransactions }) => {
      return {
        category,
        label: CATEGORY_LABELS[category] ?? category,
        amount,
        percent: activityTotal > 0 ? (amount / activityTotal) * 100 : 0,
        transactions: sortedTransactions
      };
    })
    .sort((left, right) => right.amount - left.amount);
}

function compactMoney(value: number) {
  if (Math.abs(value) >= 1000) return `${Math.round(value / 1000)}k`;
  return String(value);
}

function formatCategoryPercent(value: number) {
  if (value < 1 && value > 0) return `${value.toFixed(1)}%`;
  return `${Math.round(value)}%`;
}
