import { describe, expect, it } from "vitest";
import { defaultBudgetCategories, SHARED_EXPENSE_CATEGORIES } from "./categoryConfig";
import type { Transaction } from "../types/portfolio";

function transaction(id: string, amount: number, category: string): Transaction {
  return {
    id,
    account_id: "account",
    account_name: "Checking",
    trade_date: "2026-01-01",
    settle_date: null,
    description: id,
    amount: { amount, currency: "USD" },
    transaction_type: "payment",
    category,
    fees: { amount: 0, currency: "USD" },
    symbol: null,
    quantity: null,
    price: null
  };
}

describe("shared expense categories", () => {
  it("provides one category vocabulary for activity and budgeting", () => {
    expect(SHARED_EXPENSE_CATEGORIES.map((category) => category.id)).toContain("groceries");
    expect(new Set(SHARED_EXPENSE_CATEGORIES.map((category) => category.id)).size).toBe(SHARED_EXPENSE_CATEGORIES.length);
    expect(defaultBudgetCategories()).toHaveLength(SHARED_EXPENSE_CATEGORIES.length);
  });

  it("uses imported spending percentages as the initial budget", () => {
    const categories = defaultBudgetCategories([
      transaction("groceries-1", -75, "groceries"),
      transaction("groceries-2", -25, "groceries"),
      transaction("gas", -100, "gas"),
      transaction("income", 5000, "income")
    ]);
    expect(categories.find((category) => category.id === "groceries")?.percent).toBe(50);
    expect(categories.find((category) => category.id === "gas")?.percent).toBe(50);
    expect(categories.find((category) => category.id === "income")).toBeUndefined();
  });
});
