import type { Transaction } from "../types/portfolio";
import { resolvedCheckingCategory } from "./checkingActivity";

export type SharedCategoryDefinition = {
  id: string;
  name: string;
  defaultPercent: number;
};

// This is the single expense-category vocabulary used by checking, credit-card,
// and budgeting views. Income, refunds, and credits are intentionally excluded
// because they are not spending allocations.
export const SHARED_EXPENSE_CATEGORIES: SharedCategoryDefinition[] = [
  { id: "housing", name: "Housing", defaultPercent: 30 },
  { id: "bills_utilities", name: "Bills & utilities", defaultPercent: 10 },
  { id: "groceries", name: "Groceries", defaultPercent: 10 },
  { id: "eating_out", name: "Food & drink", defaultPercent: 5 },
  { id: "retail", name: "Shopping", defaultPercent: 5 },
  { id: "gas", name: "Gas", defaultPercent: 5 },
  { id: "travel", name: "Travel", defaultPercent: 3 },
  { id: "healthcare", name: "Health & wellness", defaultPercent: 5 },
  { id: "entertainment", name: "Entertainment", defaultPercent: 3 },
  { id: "fitness", name: "Fitness", defaultPercent: 2 },
  { id: "automotive", name: "Automotive", defaultPercent: 5 },
  { id: "cash_withdrawal", name: "Cash withdrawal", defaultPercent: 2 },
  { id: "taxes", name: "Taxes", defaultPercent: 5 },
  { id: "transfer", name: "Transfers", defaultPercent: 0 },
  { id: "zelle", name: "Zelle", defaultPercent: 0 },
  { id: "other", name: "Personal", defaultPercent: 10 }
];

export const SHARED_EXPENSE_CATEGORY_IDS = new Set(
  SHARED_EXPENSE_CATEGORIES.map((category) => category.id)
);

export function defaultBudgetCategories(transactions: Transaction[] = []) {
  const spending = new Map<string, number>();
  for (const transaction of transactions) {
    if (transaction.amount.amount >= 0) continue;
    const category = resolvedCheckingCategory(transaction);
    if (!SHARED_EXPENSE_CATEGORY_IDS.has(category)) continue;
    spending.set(category, (spending.get(category) ?? 0) + Math.abs(transaction.amount.amount));
  }
  const total = [...spending.values()].reduce((sum, amount) => sum + amount, 0);

  return SHARED_EXPENSE_CATEGORIES.map((category) => ({
    id: category.id,
    name: category.name,
    percent: total > 0 ? Number((((spending.get(category.id) ?? 0) / total) * 100).toFixed(1)) : category.defaultPercent,
    included: true
  }));
}
