import { useEffect, useMemo, useState } from "react";
import { PiggyBank, Plus, Trash2 } from "lucide-react";
import { formatDate, formatMoney } from "../lib/format";
import { formatStatementPeriod, todayDateKey } from "../lib/activityPeriods";
import { resolvedCheckingCategory } from "../lib/checkingActivity";
import { formatAccountLabel } from "../lib/accounts";
import { defaultBudgetCategories, SHARED_EXPENSE_CATEGORY_IDS } from "../lib/categoryConfig";
import type { Account, CheckingStatement, Transaction } from "../types/portfolio";
import { CheckingActivityPanel } from "./CheckingActivityPanel";

type IncomeMode = "post_tax" | "hourly";
type IncomeFrequency = "monthly" | "annual" | "biweekly";
type BudgetCategory = { id: string; name: string; percent: number; included: boolean };
type BudgetGoal = {
  id: string;
  name: string;
  amount: number;
  startDate: string;
  monthlyContribution: number;
  contributedThisMonth: number;
  contributedMonth: string;
};

type BudgetState = {
  incomeMode: IncomeMode;
  incomeAmount: string;
  incomeFrequency: IncomeFrequency;
  hoursPerWeek: string;
  hourlyRate: string;
  categories: BudgetCategory[];
  goals: BudgetGoal[];
};

type BudgetingPanelProps = {
  userScopeId?: string | null;
  checkingStatements?: CheckingStatement[];
  comparisonAccounts?: Account[];
  comparisonStatements?: CheckingStatement[];
  comparisonMonthsByAccount?: Record<string, string[]>;
  comparisonTransactions?: Transaction[];
};

export type BudgetAIContext = {
  income_basis: IncomeMode;
  income_frequency: IncomeFrequency | null;
  annual_income: number;
  monthly_income: number;
  categories: Array<{ name: string; percent: number; monthly_amount: number }>;
};

const STORAGE_KEY_PREFIX = "emerald.budget.v4";
const DEFAULT_STATE: BudgetState = {
  incomeMode: "post_tax",
  incomeAmount: "",
  incomeFrequency: "annual",
  hoursPerWeek: "40",
  hourlyRate: "",
  categories: defaultBudgetCategories(),
  goals: []
};

function resetGoalsForCurrentMonth(goals: BudgetGoal[]) {
  const currentMonth = todayDateKey().slice(0, 7);
  return goals.map((goal) => goal.contributedMonth === currentMonth
    ? goal
    : { ...goal, contributedThisMonth: 0, contributedMonth: currentMonth });
}

function storageKeyForScope(scopeId: string | null | undefined) {
  const scope = scopeId?.trim() || "overview";
  return `${STORAGE_KEY_PREFIX}:${scope}`;
}

function normalizeGoals(value: unknown) {
  if (!Array.isArray(value)) return [];
  return resetGoalsForCurrentMonth(value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const goal = item as Partial<BudgetGoal>;
    if (!goal.id || !goal.name) return [];
    return [{
      id: String(goal.id),
      name: String(goal.name),
      amount: Math.max(0, Number(goal.amount) || 0),
      startDate: typeof goal.startDate === "string" && goal.startDate ? goal.startDate : todayDateKey(),
      monthlyContribution: Math.max(0, Number(goal.monthlyContribution) || 0),
      contributedThisMonth: Math.max(0, Number(goal.contributedThisMonth) || 0),
      contributedMonth: typeof goal.contributedMonth === "string" ? goal.contributedMonth : todayDateKey().slice(0, 7)
    } satisfies BudgetGoal];
  }));
}

function readInitialState(transactions: Transaction[] = [], scopeId: string | null = null): BudgetState {
  if (typeof window === "undefined") return DEFAULT_STATE;
  try {
    // Budget data is deliberately scoped to the active account. Never fall
    // back to the legacy global key, which could expose one account's goals
    // when another account is selected in the same browser.
    const saved = window.localStorage.getItem(storageKeyForScope(scopeId));
    if (!saved) return { ...DEFAULT_STATE, categories: defaultBudgetCategories(transactions) };
    const parsed = JSON.parse(saved) as Partial<BudgetState> & { annualSalary?: string; incomeMode?: IncomeMode | "salary" };
    const savedCategories = Array.isArray(parsed.categories) && parsed.categories.length > 0 ? parsed.categories : [];
    const hasOnlySharedCategories = savedCategories.length > 0 && savedCategories.every((category) => SHARED_EXPENSE_CATEGORY_IDS.has(category.id));
    return {
      ...DEFAULT_STATE,
      ...parsed,
      incomeMode: parsed.incomeMode === "hourly" ? "hourly" : "post_tax",
      incomeAmount: parsed.incomeAmount ?? parsed.annualSalary ?? "",
      incomeFrequency: parsed.incomeFrequency ?? "annual",
      categories: hasOnlySharedCategories
        ? savedCategories.map((category) => ({ ...category, included: category.included !== false }))
        : defaultBudgetCategories(transactions),
      goals: normalizeGoals(parsed.goals)
    };
  } catch {
    return DEFAULT_STATE;
  }
}

function numberValue(value: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function formatBudgetAmount(amount: number) {
  return formatMoney({ amount, currency: "USD" }).replace(/\.00$/, "");
}

export function getBudgetForAI(): BudgetAIContext {
  const state = readInitialState();
  const annualIncome = state.incomeMode === "post_tax"
    ? numberValue(state.incomeAmount) * ({ annual: 1, monthly: 12, biweekly: 26 }[state.incomeFrequency])
    : numberValue(state.hoursPerWeek) * numberValue(state.hourlyRate) * 52;
  const monthlyIncome = annualIncome / 12;
  return {
    income_basis: state.incomeMode,
    income_frequency: state.incomeMode === "post_tax" ? state.incomeFrequency : null,
    annual_income: annualIncome,
    monthly_income: monthlyIncome,
    categories: state.categories.map((category) => ({
      name: category.name,
      percent: category.percent,
      monthly_amount: Math.round(monthlyIncome * category.percent / 100)
    }))
  };
}

export function BudgetingPanel({
  userScopeId = null,
  checkingStatements = [],
  comparisonAccounts = [],
  comparisonStatements = checkingStatements,
  comparisonMonthsByAccount = {},
  comparisonTransactions = []
}: BudgetingPanelProps) {
  const [state, setState] = useState<BudgetState>(() => readInitialState(comparisonTransactions, userScopeId));
  const [comparisonAccountIds, setComparisonAccountIds] = useState<string[] | null>(null);
  const [comparisonMonth, setComparisonMonth] = useState("");
  const [comparisonVisible, setComparisonVisible] = useState(false);

  useEffect(() => {
    window.localStorage.setItem(storageKeyForScope(userScopeId), JSON.stringify(state));
  }, [userScopeId, state]);

  useEffect(() => {
    const resetGoals = () => setState((current) => {
      const goals = resetGoalsForCurrentMonth(current.goals);
      return goals.every((goal, index) => goal === current.goals[index]) ? current : { ...current, goals };
    });
    resetGoals();
    const timer = window.setInterval(resetGoals, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const annualIncome = state.incomeMode === "post_tax"
    ? numberValue(state.incomeAmount) * ({ annual: 1, monthly: 12, biweekly: 26 }[state.incomeFrequency])
    : numberValue(state.hoursPerWeek) * numberValue(state.hourlyRate) * 52;
  const monthlyIncome = annualIncome / 12;
  const totalPercent = state.categories.reduce(
    (sum, category) => category.included ? sum + Math.max(0, category.percent || 0) : sum,
    0
  );
  const remainingPercent = 100 - totalPercent;
  const allocationsComplete = Math.abs(remainingPercent) < 0.05;
  const currentMonthSpending = useMemo(() => {
    const currentMonth = todayDateKey().slice(0, 7);
    const spending = new Map<string, number>();
    comparisonTransactions.forEach((transaction) => {
      if (transaction.amount.amount >= 0 || !transaction.trade_date.startsWith(currentMonth)) return;
      const category = resolvedCheckingCategory(transaction);
      spending.set(category, (spending.get(category) ?? 0) + Math.abs(transaction.amount.amount));
    });
    return spending;
  }, [comparisonTransactions]);
  const totalCurrentMonthSpending = useMemo(
    () => state.categories.reduce(
      (sum, category) => category.included
        ? sum + (currentMonthSpending.get(category.id) ?? 0)
        : sum,
      0
    ),
    [currentMonthSpending, state.categories]
  );
  const unspentThisMonth = monthlyIncome - totalCurrentMonthSpending;
  const monthlyCategoryBudgets = useMemo(
    () => new Map(state.categories.map((category) => [
      category.id,
      category.included ? monthlyIncome * category.percent / 100 : 0
    ])),
    [monthlyIncome, state.categories]
  );
  const comparisonAccountIdSet = useMemo(
    () => new Set(comparisonAccountIds ?? comparisonAccounts.map((account) => account.id)),
    [comparisonAccountIds, comparisonAccounts]
  );
  const comparisonPeriods = useMemo(() => {
    const selectedIds = [...comparisonAccountIdSet];
    if (!selectedIds.length) return [];
    const monthsByAccount = selectedIds.map((accountId) => new Set(
      comparisonMonthsByAccount[accountId] ?? comparisonStatements
        .filter((statement) => statement.account_id === accountId)
        .map((statement) => statement.period_end.slice(0, 7))
    ));
    if (monthsByAccount.some((monthsForAccount) => monthsForAccount.size === 0)) return [];
    const months = [...new Set(monthsByAccount.flatMap((items) => [...items]))]
      .filter((month) => monthsByAccount.every((items) => items.has(month)))
      .sort((left, right) => right.localeCompare(left));
    return months.map((month) => {
      const [year, monthNumber] = month.split("-").map(Number);
      const end = new Date(year, monthNumber, 0);
      const endKey = `${month}-${String(end.getDate()).padStart(2, "0")}`;
      const netSpending = selectedIds.reduce((sum, accountId) => {
        const accountStatements = comparisonStatements.filter(
          (statement) => statement.account_id === accountId && statement.period_end.startsWith(month)
        );
        if (accountStatements.length) {
          return sum + accountStatements.reduce((accountSum, statement) => accountSum + statement.net_spending, 0);
        }
        return sum + comparisonTransactions
          .filter((transaction) => transaction.account_id === accountId && transaction.trade_date.startsWith(month) && transaction.amount.amount < 0)
          .reduce((accountSum, transaction) => accountSum + Math.abs(transaction.amount.amount), 0);
      }, 0);
      return {
        id: month,
        label: formatStatementPeriod(endKey),
        periodStart: `${month}-01`,
        periodEnd: endKey,
        netSpending
      };
    });
  }, [comparisonAccountIdSet, comparisonMonthsByAccount, comparisonStatements, comparisonTransactions]);
  const comparisonPeriod = comparisonPeriods.find((period) => period.id === comparisonMonth) ?? null;
  const budgetedMonthlyAmount = monthlyIncome * totalPercent / 100;
  const comparisonVariance = comparisonPeriod
    ? budgetedMonthlyAmount - comparisonPeriod.netSpending
    : 0;
  const comparisonStatement = comparisonPeriod ? {
    id: `budget-comparison-${comparisonPeriod.id}`,
    account_id: "budget-comparison",
    source_file_name: "Selected account activity",
    period_start: comparisonPeriod.periodStart,
    period_end: comparisonPeriod.periodEnd,
    beginning_balance: 0,
    ending_balance: 0,
    transaction_count: comparisonTransactions.filter((transaction) =>
      comparisonAccountIdSet.has(transaction.account_id ?? "") && transaction.trade_date.startsWith(comparisonPeriod.id)
    ).length,
    transaction_net: -comparisonPeriod.netSpending,
    balance_change: -comparisonPeriod.netSpending,
    net_spending: comparisonPeriod.netSpending,
    reconciled: false
  } satisfies CheckingStatement : null;

  useEffect(() => {
    const availableIds = new Set(comparisonAccounts.map((account) => account.id));
    setComparisonAccountIds((current) => {
      if (current === null) return [...availableIds];
      const next = current.filter((id) => availableIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [comparisonAccounts]);

  useEffect(() => {
    if (comparisonMonth && !comparisonPeriods.some((period) => period.id === comparisonMonth)) {
      setComparisonMonth("");
      setComparisonVisible(false);
    }
  }, [comparisonMonth, comparisonPeriods]);

  function updateState(update: Partial<BudgetState>) {
    setState((current) => ({ ...current, ...update }));
  }

  function updateCategory(id: string, update: Partial<BudgetCategory>) {
    setState((current) => ({
      ...current,
      categories: current.categories.map((category) => category.id === id ? { ...category, ...update } : category)
    }));
  }

  function updateCategoryMonthlyAmount(id: string, value: string) {
    const monthlyAmount = Math.max(0, Number(value) || 0);
    const percent = monthlyIncome > 0 ? (monthlyAmount / monthlyIncome) * 100 : 0;
    updateCategory(id, { percent: Math.min(100, percent) });
  }

  function addCategory() {
    setState((current) => ({
      ...current,
      categories: [...current.categories, { id: `category-${Date.now()}`, name: "New category", percent: 0, included: true }]
    }));
  }

  function removeCategory(id: string) {
    setState((current) => ({
      ...current,
      categories: current.categories.filter((category) => category.id !== id)
    }));
  }

  function addGoal() {
    setState((current) => ({
      ...current,
      goals: [...current.goals, {
        id: `goal-${Date.now()}`,
        name: "New goal",
        amount: 0,
        startDate: todayDateKey(),
        monthlyContribution: 0,
        contributedThisMonth: 0,
        contributedMonth: todayDateKey().slice(0, 7)
      }]
    }));
  }

  function updateGoal(id: string, update: Partial<BudgetGoal>) {
    setState((current) => ({
      ...current,
      goals: current.goals.map((goal) => goal.id === id ? { ...goal, ...update } : goal)
    }));
  }

  function removeGoal(id: string) {
    setState((current) => ({ ...current, goals: current.goals.filter((goal) => goal.id !== id) }));
  }

  function goalCompletionDate(goal: BudgetGoal) {
    const remaining = Math.max(0, goal.amount - goal.contributedThisMonth);
    if (remaining <= 0) return todayDateKey();
    if (goal.monthlyContribution <= 0) return null;
    const months = Math.ceil(remaining / goal.monthlyContribution);
    const start = new Date(`${goal.startDate}T12:00:00`);
    const today = new Date(`${todayDateKey()}T12:00:00`);
    const firstContribution = start > today ? start : today;
    firstContribution.setMonth(firstContribution.getMonth() + Math.max(0, months - 1));
    return `${firstContribution.getFullYear()}-${String(firstContribution.getMonth() + 1).padStart(2, "0")}-${String(firstContribution.getDate()).padStart(2, "0")}`;
  }

  return (
    <section className="space-y-5" aria-labelledby="budgeting-title">
      <div className="surface p-5">
        <div className="flex items-start gap-3">
          <div className="rounded border border-primary-500/30 bg-primary-50 p-2 text-primary-400">
            <PiggyBank size={20} aria-hidden="true" />
          </div>
          <div>
            <h2 id="budgeting-title" className="text-base font-semibold text-ink-900">Budgeting</h2>
            <p className="mt-1 text-sm text-ink-500">Set your income and allocate it across your spending priorities.</p>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-end gap-4">
          <label className="w-64 max-w-full text-xs font-semibold uppercase tracking-wide text-ink-500">
            Income basis
            <select
              value={state.incomeMode === "hourly" ? "hourly" : state.incomeFrequency}
              onChange={(event) => {
                const value = event.target.value;
                updateState(value === "hourly"
                  ? { incomeMode: "hourly" }
                  : { incomeMode: "post_tax", incomeFrequency: value as IncomeFrequency });
              }}
              className="mt-2 w-full border border-ink-200 bg-panel px-3 py-2 text-sm font-normal normal-case tracking-normal text-ink-900 focus:border-primary-400 focus:outline-none"
            >
              <option value="hourly">Hours and Hourly Rate</option>
              <option value="annual">Annual</option>
              <option value="monthly">Monthly</option>
              <option value="biweekly">Biweekly</option>
            </select>
          </label>
          {state.incomeMode === "post_tax" ? (
            <>
            <label className="w-72 max-w-full text-xs font-semibold uppercase tracking-wide text-ink-500">
              Post-tax income
              <input
                type="number"
                min="0"
                step="100"
                value={state.incomeAmount}
                onChange={(event) => updateState({ incomeAmount: event.target.value })}
                onFocus={(event) => event.currentTarget.select()}
                placeholder="5,000"
                className="mt-2 w-full border border-ink-200 bg-panel px-3 py-2 text-sm font-normal normal-case tracking-normal text-ink-900 placeholder:text-ink-500 focus:border-primary-400 focus:outline-none"
              />
            </label>
            </>
          ) : (
            <>
              <label className="w-40 max-w-full text-xs font-semibold uppercase tracking-wide text-ink-500">
                Hours per week
                <input type="number" min="0" step="1" value={state.hoursPerWeek} onChange={(event) => updateState({ hoursPerWeek: event.target.value })} onFocus={(event) => event.currentTarget.select()} className="mt-2 w-full border border-ink-200 bg-panel px-3 py-2 text-sm font-normal normal-case tracking-normal text-ink-900 focus:border-primary-400 focus:outline-none" />
              </label>
              <label className="w-40 max-w-full text-xs font-semibold uppercase tracking-wide text-ink-500">
                Hourly rate
                <input type="number" min="0" step="0.01" value={state.hourlyRate} onChange={(event) => updateState({ hourlyRate: event.target.value })} onFocus={(event) => event.currentTarget.select()} placeholder="30.00" className="mt-2 w-full border border-ink-200 bg-panel px-3 py-2 text-sm font-normal normal-case tracking-normal text-ink-900 placeholder:text-ink-500 focus:border-primary-400 focus:outline-none" />
              </label>
            </>
          )}
        </div>

        <div className="mt-5 flex flex-wrap gap-3">
          <div className="w-64 max-w-full border border-ink-200 bg-ink-50/50 p-4">
            <div className="text-xs uppercase tracking-wide text-ink-500">Annual income</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums text-ink-900">{formatMoney({ amount: annualIncome, currency: "USD" })}</div>
          </div>
          <div className="w-64 max-w-full border border-ink-200 bg-ink-50/50 p-4">
            <div className="text-xs uppercase tracking-wide text-ink-500">Monthly income</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums text-ink-900">{formatMoney({ amount: annualIncome / 12, currency: "USD" })}</div>
          </div>
          <div className="w-64 max-w-full border border-ink-200 bg-ink-50/50 p-4">
            <div className="text-xs uppercase tracking-wide text-ink-500">Unspent this month</div>
            <div className={`mt-1 text-2xl font-semibold tabular-nums ${unspentThisMonth < 0 ? "text-loss" : "text-primary-700"}`}>
              {formatMoney({ amount: unspentThisMonth, currency: "USD" })}
            </div>
            <div className="mt-1 text-xs text-ink-500">Monthly income minus spending</div>
          </div>
        </div>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,0.8fr)]">
        <section className="surface p-5" aria-labelledby="budget-categories-title">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 id="budget-categories-title" className="text-base font-semibold text-ink-900">Category allocations</h2>
              <p className="mt-1 text-sm text-ink-500">Allocate 100% of your annual income.</p>
            </div>
            <button
              type="button"
              onClick={addCategory}
              className="command-button h-9 w-9 justify-center p-0"
              title="Add category"
              aria-label="Add category"
            >
              <Plus size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="mt-4 space-y-2">
            <div className="grid grid-cols-[minmax(0,1fr)_7rem_6rem_2rem] gap-2 px-3 text-right text-[10px] font-semibold uppercase tracking-wide text-ink-500">
              <span className="text-left">Category</span>
              <span>Monthly</span>
              <span>%</span>
              <span />
            </div>
            {state.categories.map((category, index) => {
              const categoryTransactions = comparisonTransactions
                .filter((transaction) => transaction.amount.amount < 0)
                .filter((transaction) => transaction.trade_date.startsWith(todayDateKey().slice(0, 7)))
                .filter((transaction) => resolvedCheckingCategory(transaction) === category.id)
                .sort((left, right) => right.trade_date.localeCompare(left.trade_date));
              return (
              <div key={category.id} className={`grid grid-cols-[minmax(0,1fr)_7rem_6rem_2rem] items-start gap-2 ${category.included ? "" : "opacity-60"}`}>
                <div className="flex min-w-0 items-start gap-2">
                <input
                  type="checkbox"
                  checked={category.included}
                  onChange={(event) => updateCategory(category.id, { included: event.target.checked })}
                  aria-label={`Include ${category.name} in budgeting calculations`}
                  title="Include in budgeting calculations"
                  className="mt-3 h-4 w-4 shrink-0 accent-primary-600"
                />
                <details className="group min-w-0 flex-1 border-b border-ink-200">
                  <summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-sm text-ink-900">
                    <span className="truncate font-semibold">{category.name}</span>
                    <span className="ml-auto text-xs tabular-nums text-ink-500">{formatMoney({ amount: currentMonthSpending.get(category.id) ?? 0, currency: "USD" })} spent</span>
                  </summary>
                  <div className="mb-2 border-l-2 border-ink-200 bg-ink-50/60 px-3 py-2 text-xs text-ink-600">
                    {categoryTransactions.length > 0 ? (
                      <div className="max-h-40 space-y-1 overflow-y-auto">
                        {categoryTransactions.map((transaction) => (
                          <div key={transaction.id} className="flex justify-between gap-3">
                            <span className="min-w-0 truncate">{transaction.description}</span>
                            <span className="shrink-0 tabular-nums">{formatMoney(transaction.amount)}</span>
                          </div>
                        ))}
                      </div>
                    ) : <span>No spending recorded this month.</span>}
                  </div>
                </details>
                </div>
                <label className="relative">
                  <span className="sr-only">{category.name} monthly dollars</span>
                  <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-ink-500">$</span>
                  <input aria-label={`${category.name} monthly dollars`} type="number" min="0" step="1" value={Math.round(monthlyIncome * category.percent / 100)} onChange={(event) => updateCategoryMonthlyAmount(category.id, event.target.value)} onFocus={(event) => event.currentTarget.select()} className="w-full border border-ink-200 bg-panel px-2 py-2 pl-5 text-right text-sm tabular-nums text-ink-900 focus:border-primary-400 focus:outline-none" />
                </label>
                <div
                  aria-label={`${category.name} percentage`}
                  title="Percentage of monthly income"
                  className="flex h-[38px] items-center justify-end px-2 text-right text-sm font-semibold tabular-nums text-ink-600"
                >
                  {category.percent.toFixed(1)}%
                </div>
                <button type="button" onClick={() => removeCategory(category.id)} disabled={state.categories.length <= 1} aria-label={`Remove ${category.name}`} className="flex h-9 w-8 items-center justify-center text-ink-500 hover:text-loss disabled:opacity-30"><Trash2 size={14} /></button>
                <div className="col-span-4 flex justify-between px-3 text-xs text-ink-500">
                  <span>
                    {formatMoney({ amount: currentMonthSpending.get(category.id) ?? 0, currency: "USD" })}/
                    {formatBudgetAmount(monthlyCategoryBudgets.get(category.id) ?? 0)} spent this month
                  </span>
                  {index === state.categories.length - 1 ? <span>Total: {totalPercent.toFixed(0)}%</span> : null}
                </div>
              </div>
              );
            })}
          </div>
          <div className={`mt-4 border px-3 py-2 text-sm ${allocationsComplete ? "border-primary-500/30 text-primary-400" : "border-amber-500/30 text-amber-300"}`}>
            {allocationsComplete ? "Your allocations total 100%." : `${Math.abs(remainingPercent).toFixed(0)}% ${remainingPercent > 0 ? "remains unallocated" : "is overallocated"}.`}
          </div>
        </section>

        <section className="surface p-5" aria-labelledby="budget-goals-title">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 id="budget-goals-title" className="text-base font-semibold text-ink-900">Goals</h2>
            <p className="mt-1 text-sm text-ink-500">Track savings goals and the monthly contribution rate needed to reach them.</p>
          </div>
          <button
            type="button"
            onClick={addGoal}
            className="command-button h-9 w-9 justify-center p-0"
            title="Add goal"
            aria-label="Add goal"
          >
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>
        {state.goals.length > 0 ? (
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {state.goals.map((goal) => {
              const completionDate = goalCompletionDate(goal);
              const remaining = Math.max(0, goal.amount - goal.contributedThisMonth);
              return (
                <article key={goal.id} className="border border-ink-200 bg-ink-50/40 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <input aria-label="Goal name" value={goal.name} onChange={(event) => updateGoal(goal.id, { name: event.target.value })} className="min-w-0 flex-1 border border-ink-200 bg-panel px-3 py-2 text-sm font-semibold text-ink-900 focus:border-primary-400 focus:outline-none" />
                    <button type="button" onClick={() => removeGoal(goal.id)} aria-label={`Remove ${goal.name}`} className="flex h-9 w-8 items-center justify-center text-ink-500 hover:text-loss"><Trash2 size={14} /></button>
                  </div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="text-xs font-semibold uppercase tracking-wide text-ink-500">Amount
                      <input aria-label={`${goal.name} amount`} type="number" min="0" step="0.01" value={goal.amount} onChange={(event) => updateGoal(goal.id, { amount: Math.max(0, Number(event.target.value) || 0) })} className="mt-1 w-full border border-ink-200 bg-panel px-3 py-2 text-sm font-normal normal-case tracking-normal text-ink-900" />
                    </label>
                    <label className="text-xs font-semibold uppercase tracking-wide text-ink-500">Start date
                      <input aria-label={`${goal.name} start date`} type="date" value={goal.startDate} onChange={(event) => updateGoal(goal.id, { startDate: event.target.value })} className="mt-1 w-full border border-ink-200 bg-panel px-3 py-2 text-sm font-normal normal-case tracking-normal text-ink-900" />
                    </label>
                    <label className="text-xs font-semibold uppercase tracking-wide text-ink-500">Monthly contribution goal
                      <input aria-label={`${goal.name} monthly contribution goal`} type="number" min="0" step="0.01" value={goal.monthlyContribution} onChange={(event) => updateGoal(goal.id, { monthlyContribution: Math.max(0, Number(event.target.value) || 0) })} className="mt-1 w-full border border-ink-200 bg-panel px-3 py-2 text-sm font-normal normal-case tracking-normal text-ink-900" />
                    </label>
                    <label className="text-xs font-semibold uppercase tracking-wide text-ink-500">Contributed this month
                      <input aria-label={`${goal.name} contributed this month`} type="number" min="0" step="0.01" value={goal.contributedThisMonth} onChange={(event) => updateGoal(goal.id, { contributedThisMonth: Math.max(0, Number(event.target.value) || 0), contributedMonth: todayDateKey().slice(0, 7) })} className="mt-1 w-full border border-ink-200 bg-panel px-3 py-2 text-sm font-normal normal-case tracking-normal text-ink-900" />
                    </label>
                  </div>
                  <div className="mt-4 grid gap-2 text-sm text-ink-600 sm:grid-cols-2">
                    <div>Remaining: <span className="font-semibold tabular-nums text-ink-900">{formatMoney({ amount: remaining, currency: "USD" })}</span></div>
                    <div>Estimated completion: <span className="font-semibold text-ink-900">{completionDate ? formatDate(completionDate) : "Set a monthly contribution"}</span></div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : <div className="mt-4 border border-dashed border-ink-200 px-4 py-6 text-center text-sm text-ink-500">No goals yet. Click Add goal to create one.</div>}
        </section>
      </div>

      {comparisonVisible && comparisonPeriod && false && <section className="surface p-5" aria-labelledby="budget-comparison-title">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="budget-comparison-title" className="text-base font-semibold text-ink-900">Compare to checking</h2>
            <p className="mt-1 text-sm text-ink-500">Compare your budget with an imported checking statement period.</p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <details className="relative min-w-56">
              <summary className="cursor-pointer list-none text-xs font-semibold uppercase tracking-wide text-ink-500 focus:outline-none">
                <span className="block border border-ink-200 bg-panel px-3 py-2 normal-case tracking-normal text-ink-900">
                  Accounts included ({comparisonAccountIdSet.size}/{comparisonAccounts.length})
                </span>
              </summary>
              <div className="absolute left-0 top-full z-20 mt-1 min-w-full border border-ink-200 bg-panel p-3 shadow-lg">
                <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-ink-500">Select accounts</div>
                <div className="space-y-2">
                {comparisonAccounts.map((account) => (
                  <label key={account.id} className="flex items-center gap-1.5 text-sm text-ink-700">
                    <input
                      type="checkbox"
                      checked={comparisonAccountIdSet.has(account.id)}
                      onChange={() => {
                        setComparisonAccountIds((current) => {
                          const next = new Set(current ?? comparisonAccounts.map((item) => item.id));
                          if (next.has(account.id)) next.delete(account.id);
                          else next.add(account.id);
                          return [...next];
                        });
                        setComparisonVisible(false);
                      }}
                      aria-label={`Include ${formatAccountLabel(account)} in comparison`}
                      className="h-4 w-4 accent-white"
                    />
                    <span>{formatAccountLabel(account)}</span>
                  </label>
                ))}
                </div>
              </div>
            </details>
            <label className="text-xs font-semibold uppercase tracking-wide text-ink-500">
              Statement period
              <select value={comparisonMonth} onChange={(event) => { setComparisonMonth(event.target.value); setComparisonVisible(false); }} className="mt-2 min-w-64 border border-ink-200 bg-panel px-3 py-2 text-sm font-normal normal-case tracking-normal text-ink-900 focus:border-primary-400 focus:outline-none" aria-label="Checking statement period">
                <option value="">Select a month</option>
                {comparisonPeriods.map((period) => <option key={period.id} value={period.id}>{period.label}</option>)}
              </select>
            </label>
            <button type="button" className="command-button" disabled={!comparisonPeriod} onClick={() => setComparisonVisible(true)}>Compare</button>
          </div>
        </div>
        {comparisonVisible && comparisonPeriod ? (
          <>
            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <div className="border border-ink-200 bg-ink-50/50 p-4">
                <div className="text-xs uppercase tracking-wide text-ink-500">Statement period</div>
                <div className="mt-1 text-sm font-semibold text-ink-900">{comparisonPeriod!.label}</div>
              </div>
              <div className="border border-ink-200 bg-ink-50/50 p-4">
                <div className="text-xs uppercase tracking-wide text-ink-500">Selected accounts net spending</div>
                <div className="mt-1 text-xl font-semibold tabular-nums text-ink-900">{formatMoney({ amount: comparisonPeriod!.netSpending, currency: "USD" })}</div>
              </div>
              <div className="border border-ink-200 bg-ink-50/50 p-4">
                <div className="text-xs uppercase tracking-wide text-ink-500">Budgeted for month</div>
                <div className="mt-1 text-xl font-semibold tabular-nums text-ink-900">{formatMoney({ amount: budgetedMonthlyAmount, currency: "USD" })}</div>
                <div className={`mt-1 text-xs ${comparisonVariance >= 0 ? "text-primary-400" : "text-amber-300"}`}>
                  {formatMoney({ amount: Math.abs(comparisonVariance), currency: "USD" })} {comparisonVariance >= 0 ? "under budget" : "over budget"}
                </div>
              </div>
            </div>
            {comparisonStatement ? (
              <div className="mt-5">
                <CheckingActivityPanel
                  transactions={comparisonTransactions.filter((transaction) => comparisonAccountIdSet.has(transaction.account_id ?? ""))}
                  currentBalance={0}
                  periodLabel={comparisonPeriod!.label}
                  activityPeriod="monthly"
                  selectedMonth={comparisonPeriod!.id}
                  onSelectMonth={() => undefined}
                  selectedDate={null}
                  onSelectDate={() => undefined}
                  selectedQuarter={null}
                  onSelectQuarter={() => undefined}
                  selectedYear={null}
                  onSelectYear={() => undefined}
                  statements={[comparisonStatement!]}
                  selectedStatementId={comparisonStatement!.id}
                  onSelectStatement={() => undefined}
                  showTransactions={false}
                  showAnalysis={true}
                  showSpendingChart={false}
                  exactStatementPeriod={true}
                />
              </div>
            ) : null}
          </>
        ) : null}
      </section>}
    </section>
  );
}
