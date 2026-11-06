import { describe, expect, it } from "vitest";
import { resolvedCheckingCategory, selectCheckingActivity } from "./checkingActivity";
import { formatLocalDate } from "./activityPeriods";
import type { Transaction } from "../types/portfolio";

const transaction = (trade_date: string): Transaction => ({
  id: trade_date,
  account_name: "Checking",
  symbol: null,
  transaction_type: "debit",
  category: "other",
  trade_date,
  settle_date: null,
  description: "Test transaction",
  quantity: 1,
  price: { amount: 1, currency: "USD" },
  amount: { amount: -1, currency: "USD" }
  ,fees: { amount: 0, currency: "USD" }
});

describe("selectCheckingActivity", () => {
  it("uses the selected period when no statement is selected", () => {
    const today = new Date();
    const sixDaysAgo = new Date(today);
    sixDaysAgo.setDate(today.getDate() - 6);
    const result = selectCheckingActivity(
      [transaction(formatLocalDate(today)), transaction(formatLocalDate(sixDaysAgo))],
      null,
      "weekly",
      null
    );

    expect(result).toHaveLength(2);
  });

  it("uses a selected statement only until the period control clears it", () => {
    const result = selectCheckingActivity(
      [transaction("2026-10-22"), transaction("2026-10-15")],
      {
        id: "statement",
        account_id: "account",
        source_file_name: "statement.pdf",
        period_start: "2026-10-01",
        period_end: "2026-10-31",
        beginning_balance: 0,
        ending_balance: 0,
        transaction_count: 2,
        transaction_net: 0,
        balance_change: 0,
        net_spending: 0,
        reconciled: true
      },
      "daily",
      null
    );

    expect(result).toHaveLength(2);
  });

  it("treats a multi-month statement record as the calendar month of its end date", () => {
    const result = selectCheckingActivity(
      [transaction("2026-09-22"), transaction("2026-10-15")],
      {
        id: "statement",
        account_id: "account",
        source_file_name: "statement.pdf",
        period_start: "2026-09-01",
        period_end: "2026-10-31",
        beginning_balance: 0,
        ending_balance: 0,
        transaction_count: 2,
        transaction_net: 0,
        balance_change: 0,
        net_spending: 0,
        reconciled: true
      },
      "monthly",
      "2026-10"
    );

    expect(result).toHaveLength(1);
    expect(result[0].trade_date).toBe("2026-10-15");
  });

  it("includes a payment whose settlement date is the selected day", () => {
    const item = transaction("2026-09-24");
    item.settle_date = "2026-09-25";
    const result = selectCheckingActivity([item], null, "daily", null, "2026-09-25");

    expect(result).toHaveLength(1);
  });
});

describe("resolvedCheckingCategory", () => {
  it("upgrades legacy Personal food merchants for existing imported activity", () => {
    const grocery = transaction("2026-10-01");
    grocery.description = "Card Purchase 10/01 Stater Bros Markets #144";
    const dining = transaction("2026-10-02");
    dining.description = "TST* Local Ramen Kitchen";

    expect(resolvedCheckingCategory(grocery)).toBe("groceries");
    expect(resolvedCheckingCategory(dining)).toBe("eating_out");
  });

  it("does not replace a category supplied by the import", () => {
    const item = transaction("2026-10-03");
    item.category = "retail";
    item.description = "Whole Foods Market";

    expect(resolvedCheckingCategory(item)).toBe("retail");
  });

  it("normalizes Plaid's equivalent Personal categories into one bucket", () => {
    for (const category of ["personal", "miscellaneous", "general_merchandise", "service"]) {
      const item = transaction("2026-10-03");
      item.category = category;
      expect(resolvedCheckingCategory(item)).toBe("other");
    }
  });

  it("assigns tax-related expenses to taxes even when an old category exists", () => {
    const item = transaction("2026-10-15");
    item.description = "State estimated tax payment";
    item.category = "other";

    expect(resolvedCheckingCategory(item)).toBe("taxes");
  });

  it("recognizes tax credits and avoids matching unrelated words such as taxi", () => {
    const refund = transaction("2026-10-16");
    refund.description = "IRS tax refund";
    refund.amount.amount = 125;
    const taxi = transaction("2026-10-17");
    taxi.description = "Taxi ride";

    expect(resolvedCheckingCategory(refund)).toBe("taxes");
    expect(resolvedCheckingCategory(taxi)).not.toBe("taxes");
  });

  it("recognizes common food keywords in legacy Personal activity", () => {
    const tacos = transaction("2026-10-04");
    tacos.category = "personal";
    tacos.description = "Card Purchase Tacos El Rancho Pomona CA Card 3733";
    const bjs = transaction("2026-10-05");
    bjs.category = "personal";
    bjs.description = "Card Purchase BJ's Restaurant Brewhouse Chino CA Card 3733";
    const brewWorks = transaction("2026-10-06");
    brewWorks.category = "other";
    brewWorks.description = "Card Purchase Innovation Brew Works Pomona CA Card 3733";
    const canes = transaction("2026-10-07");
    canes.category = "personal";
    canes.description = "Card Purchase Tst*Raising Cane's Claremont CA Card 3733";
    const kitchen = transaction("2026-10-08");
    kitchen.category = "other";
    kitchen.description = "Card Purchase Local Kitchen Pomona CA Card 3733";
    const neighborhood = transaction("2026-10-09");
    neighborhood.category = "personal";
    neighborhood.description = "Card Purchase Neighborhood Market Pomona CA Card 3733";
    const food4less = transaction("2026-10-10");
    food4less.category = "other";
    food4less.description = "Card Purchase With Pin Food 4 Less #348 Pomona CA Card";

    expect(resolvedCheckingCategory(tacos)).toBe("eating_out");
    expect(resolvedCheckingCategory(bjs)).toBe("eating_out");
    expect(resolvedCheckingCategory(brewWorks)).toBe("eating_out");
    expect(resolvedCheckingCategory(canes)).toBe("eating_out");
    expect(resolvedCheckingCategory(kitchen)).toBe("eating_out");
    expect(resolvedCheckingCategory(neighborhood)).toBe("groceries");
    expect(resolvedCheckingCategory(food4less)).toBe("groceries");
  });
});
