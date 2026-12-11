import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PiggyBank, Plus, Trash2 } from "lucide-react";
import { formatMoney } from "../lib/format";
import { formatStatementPeriod, todayDateKey } from "../lib/activityPeriods";
import { resolvedCheckingCategory } from "../lib/checkingActivity";
import { formatAccountLabel } from "../lib/accounts";
import { defaultBudgetCategories, SHARED_EXPENSE_CATEGORY_IDS } from "../lib/categoryConfig";
import type { Account, CheckingStatement, Transaction } from "../types/portfolio";
import { CheckingActivityPanel } from "./CheckingActivityPanel";
import { GoalsPanel } from "./GoalsPanel";
import { NumberInput } from "./NumberInput";
import { dollarStepper, unitStepper } from "../lib/numberSteps";
import { diffGoals, goalsToUpload, normalizeGoals, type SavingsGoal } from "../lib/goals";
import { deleteGoal, fetchGoals, saveGoal } from "../lib/api";

type IncomeMode = "post_tax" | "hourly";
type IncomeFrequency = "monthly" | "annual" | "biweekly";
type BudgetCategory = { id: string; name: string; percent: number; included: boolean };

type BudgetState = {
  incomeMode: IncomeMode;
  incomeAmount: string;
  incomeFrequency: IncomeFrequency;
  hoursPerWeek: string;
  hourlyRate: string;
  categories: BudgetCategory[];
};

type BudgetingPanelProps = {
  userScopeId?: string | null;
  checkingStatements?: CheckingStatement[];
  comparisonAccounts?: Account[];
  comparisonStatements?: CheckingStatement[];
  comparisonMonthsByAccount?: Record<string, string[]>;
  comparisonTransactions?: Transaction[];
  /** Goals the plan allows (Basic: 1); null means unlimited. */
  goalLimit?: number | null;
  onUpgrade?: () => void;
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
  // A new budget starts at $5,000 a month after tax; people change it to their own pay.
  incomeMode: "post_tax",
  incomeAmount: "5000",
  incomeFrequency: "monthly",
  hoursPerWeek: "40",
  hourlyRate: "",
  categories: defaultBudgetCategories()
};

function storageKeyForScope(scopeId: string | null | undefined) {
  const scope = scopeId?.trim() || "overview";
  return `${STORAGE_KEY_PREFIX}:${scope}`;
}

// Goals used to live in this browser's budget data. They now sync through
// the API per signed-in user; older browser goals wait here until uploaded.
const PENDING_GOALS_PREFIX = "emerald.goals.pending";

function pendingGoalsKey(scopeId: string | null | undefined) {
  return `${PENDING_GOALS_PREFIX}:${scopeId?.trim() || "overview"}`;
}

/** Move browser-stored goals aside before the budget data is rewritten without them. */
function setAsideBrowserGoals(scopeId: string | null | undefined) {
  if (typeof window === "undefined") return;
  try {
    const saved = window.localStorage.getItem(storageKeyForScope(scopeId));
    const legacy = saved ? (JSON.parse(saved) as { goals?: unknown }).goals : undefined;
    if (!Array.isArray(legacy) || legacy.length === 0) return;
    const pendingRaw = window.localStorage.getItem(pendingGoalsKey(scopeId));
    const pending = pendingRaw ? JSON.parse(pendingRaw) : [];
    const merged = [...(Array.isArray(pending) ? pending : []), ...legacy];
    window.localStorage.setItem(pendingGoalsKey(scopeId), JSON.stringify(merged));
  } catch {
    // Unreadable browser data is ignored; server goals are unaffected.
  }
}

function readPendingGoals(scopeId: string | null | undefined): SavingsGoal[] {
  try {
    const raw = window.localStorage.getItem(pendingGoalsKey(scopeId));
    const goals = normalizeGoals(raw ? JSON.parse(raw) : [], todayDateKey());
    return [...new Map(goals.map((goal) => [goal.id, goal])).values()];
  } catch {
    return [];
  }
}

function clearPendingGoals(scopeId: string | null | undefined) {
  try {
    window.localStorage.removeItem(pendingGoalsKey(scopeId));
  } catch {
    // Nothing else to do; the next load retries.
  }
}

function readInitialState(transactions: Transaction[] = [], scopeId: string | null = null): BudgetState {
  if (typeof window === "undefined") return DEFAULT_STATE;
  try {
    // Budget data is deliberately scoped to the active account. Never fall
    // back to the legacy global key, which could expose one account's goals
    // when another account is selected in the same browser.
    const saved = window.localStorage.getItem(storageKeyForScope(scopeId));
    if (!saved) return { ...DEFAULT_STATE, categories: defaultBudgetCategories(transactions) };
    const { goals: _browserGoals, ...parsed } = JSON.parse(saved) as Partial<BudgetState> & {
      annualSalary?: string;
      incomeMode?: IncomeMode | "salary";
      goals?: unknown;
    };
    const savedIncome = String(parsed.incomeAmount ?? parsed.annualSalary ?? "").trim();
    const noSavedIncome = parsed.incomeMode !== "hourly" && savedIncome === "";
    const savedCategories = Array.isArray(parsed.categories) && parsed.categories.length > 0 ? parsed.categories : [];
    const hasOnlySharedCategories = savedCategories.length > 0 && savedCategories.every((category) => SHARED_EXPENSE_CATEGORY_IDS.has(category.id));
    return {
      ...DEFAULT_STATE,
      ...parsed,
      incomeMode: parsed.incomeMode === "hourly" ? "hourly" : "post_tax",
      // A blank saved income was never set by the person, so it takes the default.
      ...(noSavedIncome
        ? { incomeAmount: DEFAULT_STATE.incomeAmount, incomeFrequency: DEFAULT_STATE.incomeFrequency }
        : { incomeAmount: savedIncome, incomeFrequency: parsed.incomeFrequency ?? "annual" }),
      categories: hasOnlySharedCategories
        ? savedCategories.map((category) => ({ ...category, included: category.included !== false }))
        : defaultBudgetCategories(transactions)
    };
  } catch {
    return DEFAULT_STATE;
  }
}

function numberValue(value: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** This month's spending (negative amounts) by category, newest first. */
export function groupCurrentMonthSpending(transactions: Transaction[], currentMonth: string) {
  const spending = new Map<string, number>();
  const byCategory = new Map<string, Transaction[]>();
  transactions.forEach((transaction) => {
    if (transaction.amount.amount >= 0 || !transaction.trade_date.startsWith(currentMonth)) return;
    const category = resolvedCheckingCategory(transaction);
    spending.set(category, (spending.get(category) ?? 0) + Math.abs(transaction.amount.amount));
    byCategory.set(category, [...(byCategory.get(category) ?? []), transaction]);
  });
  byCategory.forEach((items) => items.sort((left, right) => right.trade_date.localeCompare(left.trade_date)));
  return { spending, transactions: byCategory };
}

/** Keep only digits and one decimal point, so the box always holds a plain amount. */
export function sanitizeBudgetAmount(value: string) {
  const cleaned = value.replace(/[^\d.]/g, "");
  const dot = cleaned.indexOf(".");
  return dot === -1 ? cleaned : cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, "");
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
  comparisonTransactions = [],
  goalLimit = null,
  onUpgrade
}: BudgetingPanelProps) {
  const [state, setState] = useState<BudgetState>(() => {
    setAsideBrowserGoals(userScopeId);
    return readInitialState(comparisonTransactions, userScopeId);
  });
  const [goals, setGoals] = useState<SavingsGoal[]>([]);
  const [goalsLoading, setGoalsLoading] = useState(true);
  const [goalsError, setGoalsError] = useState<string | null>(null);
  const goalSaveQueues = useRef(new Map<string, Promise<unknown>>());
  const [comparisonAccountIds, setComparisonAccountIds] = useState<string[] | null>(null);
  const [comparisonMonth, setComparisonMonth] = useState("");
  const [comparisonVisible, setComparisonVisible] = useState(false);

  useEffect(() => {
    window.localStorage.setItem(storageKeyForScope(userScopeId), JSON.stringify(state));
  }, [userScopeId, state]);

  const loadGoals = useCallback(async () => {
    setGoalsLoading(true);
    setGoalsError(null);
    try {
      let stored = await fetchGoals();
      const toUpload = goalsToUpload(stored, readPendingGoals(userScopeId));
      if (toUpload.length > 0) {
        stored = [...stored, ...(await Promise.all(toUpload.map(saveGoal)))];
      }
      clearPendingGoals(userScopeId);
      setGoals(stored);
    } catch {
      setGoalsError("Your goals couldn't be loaded. Check your connection and try again.");
    } finally {
      setGoalsLoading(false);
    }
  }, [userScopeId]);

  useEffect(() => {
    void loadGoals();
  }, [loadGoals]);

  // Saves for one goal run in order so a slow request cannot overwrite a newer one.
  function queueGoalWrite(goalId: string, write: () => Promise<unknown>) {
    const previous = goalSaveQueues.current.get(goalId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(write);
    goalSaveQueues.current.set(goalId, next);
    return next;
  }

  function handleGoalsChange(next: SavingsGoal[]) {
    const { saves, deletes } = diffGoals(goals, next);
    setGoals(next);
    const writes = [
      ...saves.map((goal) => queueGoalWrite(goal.id, () => saveGoal(goal))),
      ...deletes.map((id) => queueGoalWrite(id, () => deleteGoal(id)))
    ];
    Promise.all(writes).catch(() => {
      void loadGoals().then(() => setGoalsError("A change couldn't be saved, so your goals were reloaded from your account."));
    });
  }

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
  // Categorizing a transaction is slow, so it happens once per transaction
  // list, not once per category on every keystroke.
  const { spending: currentMonthSpending, transactions: currentMonthTransactionsByCategory } = useMemo(
    () => groupCurrentMonthSpending(comparisonTransactions, todayDateKey().slice(0, 7)),
    [comparisonTransactions]
  );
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
        // Spend for this calendar month only. A statement ending this month
        // usually starts last month, so it is a fallback for months that have
        // no imported transactions.
        const monthTransactions = comparisonTransactions.filter(
          (transaction) => transaction.account_id === accountId && transaction.trade_date.startsWith(month)
        );
        if (monthTransactions.length) {
          return sum + monthTransactions
            .filter((transaction) => transaction.amount.amount < 0)
            .reduce((accountSum, transaction) => accountSum + Math.abs(transaction.amount.amount), 0);
        }
        const accountStatements = comparisonStatements.filter(
          (statement) => statement.account_id === accountId && statement.period_end.startsWith(month)
        );
        return sum + accountStatements.reduce((accountSum, statement) => accountSum + statement.net_spending, 0);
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
              <NumberInput
                wrapperClassName="mt-2"
                stepper={dollarStepper}
                inputMode="decimal"
                min="0"
                step="100"
                value={state.incomeAmount}
                onChange={(event) => updateState({ incomeAmount: event.target.value })}
                onFocus={(event) => event.currentTarget.select()}
                placeholder="5,000"
                className="w-full border border-ink-200 bg-panel px-3 py-2 text-sm font-normal normal-case tracking-normal text-ink-900 placeholder:text-ink-500 focus:border-primary-400 focus:outline-none"
              />
            </label>
            </>
          ) : (
            <>
              <label className="w-40 max-w-full text-xs font-semibold uppercase tracking-wide text-ink-500">
                Hours per week
                <NumberInput wrapperClassName="mt-2" stepper={unitStepper} inputMode="decimal" min="0" step="1" value={state.hoursPerWeek} onChange={(event) => updateState({ hoursPerWeek: event.target.value })} onFocus={(event) => event.currentTarget.select()} className="w-full border border-ink-200 bg-panel px-3 py-2 text-sm font-normal normal-case tracking-normal text-ink-900 focus:border-primary-400 focus:outline-none" />
              </label>
              <label className="w-40 max-w-full text-xs font-semibold uppercase tracking-wide text-ink-500">
                Hourly rate
                <NumberInput wrapperClassName="mt-2" stepper={unitStepper} inputMode="decimal" min="0" step="0.01" value={state.hourlyRate} onChange={(event) => updateState({ hourlyRate: event.target.value })} onFocus={(event) => event.currentTarget.select()} placeholder="30.00" className="w-full border border-ink-200 bg-panel px-3 py-2 text-sm font-normal normal-case tracking-normal text-ink-900 placeholder:text-ink-500 focus:border-primary-400 focus:outline-none" />
              </label>
            </>
          )}
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-3">
          <div className="border border-ink-200 bg-ink-50/50 p-3 sm:w-64 sm:max-w-full sm:p-4">
            <div className="text-xs uppercase tracking-wide text-ink-500">Annual income</div>
            <div className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl text-ink-900">{formatMoney({ amount: annualIncome, currency: "USD" })}</div>
          </div>
          <div className="border border-ink-200 bg-ink-50/50 p-3 sm:w-64 sm:max-w-full sm:p-4">
            <div className="text-xs uppercase tracking-wide text-ink-500">Monthly income</div>
            <div className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl text-ink-900">{formatMoney({ amount: annualIncome / 12, currency: "USD" })}</div>
          </div>
          <div className="col-span-2 border border-ink-200 bg-ink-50/50 p-3 sm:w-64 sm:max-w-full sm:p-4">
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
              {monthlyIncome <= 0 ? <p className="mt-1 text-sm font-medium text-amber-700">Enter your income above to set monthly amounts.</p> : null}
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
            <div className="hidden grid-cols-[minmax(0,1fr)_7rem_6rem_2rem] gap-2 px-3 text-right text-[10px] font-semibold uppercase tracking-wide text-ink-500 sm:grid">
              <span className="text-left">Category</span>
              <span>Monthly</span>
              <span>%</span>
              <span />
            </div>
            {state.categories.map((category, index) => {
              const categoryTransactions = currentMonthTransactionsByCategory.get(category.id) ?? [];
              return (
              <div key={category.id} className={`budget-allocation-row grid grid-cols-[minmax(0,1fr)_4.5rem_2rem] items-start gap-x-2 gap-y-1 sm:grid-cols-[minmax(0,1fr)_7rem_6rem_2rem] sm:gap-2 ${category.included ? "" : "opacity-60"}`}>
                <div className="col-span-2 flex min-w-0 items-start gap-2 sm:col-span-1">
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
                    <span className="ml-auto hidden text-xs tabular-nums text-ink-500 sm:inline">{formatMoney({ amount: currentMonthSpending.get(category.id) ?? 0, currency: "USD" })} spent</span>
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
                <label className="relative order-3 sm:order-none">
                  <span className="sr-only">{category.name} monthly dollars</span>
                  <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-ink-500">$</span>
                  <BudgetAmountInput
                    label={`${category.name} monthly dollars`}
                    amount={Math.round(monthlyIncome * category.percent / 100)}
                    disabled={monthlyIncome <= 0}
                    onAmountChange={(value) => updateCategoryMonthlyAmount(category.id, value)}
                  />
                </label>
                <div
                  aria-label={`${category.name} percentage`}
                  title="Percentage of monthly income"
                  className="order-4 flex h-[38px] items-center justify-end px-1 text-right text-sm font-semibold tabular-nums text-ink-600 sm:order-none sm:px-2"
                >
                  {category.percent.toFixed(1)}%
                </div>
                <button type="button" onClick={() => removeCategory(category.id)} disabled={state.categories.length <= 1} aria-label={`Remove ${category.name}`} className="order-2 flex h-9 w-8 items-center justify-center text-ink-500 hover:text-loss disabled:opacity-30 sm:order-none"><Trash2 size={14} /></button>
                <div className="order-5 col-span-3 flex justify-between gap-2 px-3 pb-2 text-xs text-ink-500 max-sm:mb-1 max-sm:border-b max-sm:border-ink-200 max-sm:px-1 sm:order-none sm:col-span-4 sm:pb-0">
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

        <GoalsPanel
          goals={goals}
          onChange={handleGoalsChange}
          loading={goalsLoading}
          error={goalsError}
          onRetry={() => void loadGoals()}
          goalLimit={goalLimit}
          onUpgrade={onUpgrade}
        />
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

/**
 * Monthly dollar box for a category. Amounts are stored as a share of income,
 * so the shown value is recalculated (and rounded) from that share. While the
 * person is typing, show exactly what they typed instead, so the field never
 * fights the keyboard; it tidies up when they leave the field.
 *
 * This is a text box, not type="number": a number box's spin arrows repeat
 * while held, and if the browser misses the release (touch long-press,
 * pointer let go outside the window) the amount keeps counting up by itself.
 * Arrow keys still step by $1, one step per key press.
 */
export function BudgetAmountInput({ label, amount, disabled, onAmountChange }: {
  label: string;
  amount: number;
  disabled: boolean;
  onAmountChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  function commit(value: string) {
    setDraft(value);
    onAmountChange(value);
  }
  return (
    <input
      aria-label={label}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      disabled={disabled}
      placeholder={disabled ? "Add income first" : undefined}
      value={disabled ? "" : draft ?? String(amount)}
      onChange={(event) => commit(sanitizeBudgetAmount(event.target.value))}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        const current = Number(draft ?? amount) || 0;
        commit(String(Math.max(0, Math.round(current) + (event.key === "ArrowUp" ? 1 : -1))));
      }}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => setDraft(null)}
      className="w-full border border-ink-200 bg-panel px-2 py-2 pl-5 text-right text-sm tabular-nums text-ink-900 placeholder:text-left placeholder:text-xs placeholder:text-ink-500 focus:border-primary-400 focus:outline-none disabled:cursor-not-allowed disabled:bg-ink-50"
    />
  );
}
