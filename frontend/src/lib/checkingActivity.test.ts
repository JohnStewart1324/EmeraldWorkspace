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

  it("sorts checking activity newest first with stable tie-breakers", () => {
    const older = transaction("2026-09-24");
    older.id = "older";
    const newer = transaction("2026-09-25");
    newer.id = "newer";
    const sameDay = transaction("2026-09-25");
    sameDay.id = "same-day-larger";
    sameDay.amount.amount = -25;

    const result = selectCheckingActivity([older, sameDay, newer], null, "yearly", null);
    expect(result.map((item) => item.id)).toEqual(["same-day-larger", "newer", "older"]);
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

  it("groups rent with housing", () => {
    const item = transaction("2026-10-04");
    item.description = "Apartment rent";
    item.amount.amount = -1800;
    item.category = "rent";
    expect(resolvedCheckingCategory(item)).toBe("housing");
  });

  it("groups credit card payments with transfers", () => {
    const item = transaction("2026-10-05");
    item.description = "Credit Card Payment";
    item.category = "housing";
    expect(resolvedCheckingCategory(item)).toBe("transfer");
  });

  it("normalizes shops and common shopping merchants to Shopping", () => {
    const shops = transaction("2026-10-06");
    shops.category = "shops";
    expect(resolvedCheckingCategory(shops)).toBe("retail");

    const merchant = transaction("2026-10-07");
    merchant.description = "Target store purchase";
    merchant.category = "other";
    expect(resolvedCheckingCategory(merchant)).toBe("retail");
  });

  it("normalizes Plaid's equivalent Personal categories into one bucket", () => {
    for (const category of ["personal", "miscellaneous", "service"]) {
      const item = transaction("2026-10-03");
      item.category = category;
      expect(resolvedCheckingCategory(item)).toBe("other");
    }
    const merchandise = transaction("2026-10-03");
    merchandise.category = "general_merchandise";
    expect(resolvedCheckingCategory(merchandise)).toBe("retail");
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

describe("calendar months do not overlap", () => {
  it("counts a purchase that settles next month only in the month it posted", () => {
    const item = transaction("2026-10-31");
    item.settle_date = "2026-11-02";

    expect(selectCheckingActivity([item], null, "monthly", "2026-10")).toHaveLength(1);
    expect(selectCheckingActivity([item], null, "monthly", "2026-11")).toHaveLength(0);
  });

  it("keeps each month's transactions inside that month", () => {
    const items = ["2026-10-01", "2026-10-31", "2026-11-01", "2026-11-30", "2026-12-01"].map((day) => transaction(day));
    const november = selectCheckingActivity(items, null, "monthly", "2026-11").map((item) => item.trade_date);

    expect(november.sort()).toEqual(["2026-11-01", "2026-11-30"]);
  });
});
