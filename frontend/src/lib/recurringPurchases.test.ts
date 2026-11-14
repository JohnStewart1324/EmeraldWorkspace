import { describe, expect, it } from "vitest";
import { findRecurringPurchases, mergeRecurringPurchases } from "./recurringPurchases";
import type { Transaction } from "../types/portfolio";

function transaction(id: string, description: string, date: string, amount: number, category: string | null = null): Transaction {
  return {
    id,
    account_name: "Checking",
    symbol: null,
    transaction_type: "purchase",
    category,
    trade_date: date,
    settle_date: null,
    quantity: null,
    price: null,
    amount: { amount, currency: "USD" },
    fees: { amount: 0, currency: "USD" },
    description
  };
}

describe("recurring purchase detection", () => {
  it("keeps fixed-amount rent as a bill", () => {
    const result = findRecurringPurchases([
      transaction("1", "Rent Payment", "2026-05-03", -1650, "housing"),
      transaction("2", "Rent Payment", "2026-06-03", -1650, "housing"),
      transaction("3", "Rent Payment", "2026-07-03", -1650, "housing")
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].category).toBe("bill");
    expect(result[0].monthlyAmount).toBe(1650);
  });

  it("does not average variable expenses into a subscription", () => {
    const result = findRecurringPurchases([
      transaction("1", "Dinner", "2026-05-03", -42),
      transaction("2", "Dinner", "2026-06-03", -58),
      transaction("3", "Dinner", "2026-07-03", -37)
    ]);

    expect(result).toHaveLength(0);
  });

  it("keeps monthly bills when the billed amount changes", () => {
    const result = findRecurringPurchases([
      transaction("1", "Apartment Housing Payment", "2026-05-03", -1650, "housing"),
      transaction("2", "ACH lease transfer 4837", "2026-06-03", -1675, "housing"),
      transaction("3", "Monthly home payment", "2026-07-03", -1650, "housing")
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].category).toBe("bill");
    expect(result[0].monthlyAmount).toBeCloseTo(1658.33, 2);
  });

  it("does not treat automated credit-card payments as recurring spending", () => {
    const result = findRecurringPurchases([
      transaction("1", "AUTOMATIC PAYMENT - THANK YOU", "2026-05-03", -400, "loan_payments_credit_card_payment"),
      transaction("2", "AUTOMATIC PAYMENT - THANK YOU", "2026-06-03", -400, "loan_payments_credit_card_payment"),
      transaction("3", "AUTOMATIC PAYMENT - THANK YOU", "2026-07-03", -400, "loan_payments_credit_card_payment")
    ]);

    expect(result).toHaveLength(0);
  });

  it("allows a missed month when the fixed amount still establishes a monthly cadence", () => {
    const result = findRecurringPurchases([
      transaction("1", "Streaming Service", "2026-01-05", -14.99),
      transaction("2", "Streaming Service", "2026-02-05", -14.99),
      transaction("3", "Streaming Service", "2026-04-05", -14.99),
      transaction("4", "Streaming Service", "2026-05-05", -14.99)
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].monthlyAmount).toBe(14.99);
  });

  it("supplements Plaid streams with recurring history that Plaid omitted", () => {
    const plaid = [{
      id: "plaid-stream",
      merchant: "Music Service",
      category: "subscription" as const,
      monthlyAmount: 9.99,
      lastCharged: "2026-07-01",
      occurrences: 6,
      averageIntervalDays: 30,
      status: "active" as const
    }];
    const history = [{
      id: "history-rent",
      merchant: "Rent Payment",
      category: "bill" as const,
      monthlyAmount: 1600,
      lastCharged: "2026-07-03",
      occurrences: 6,
      averageIntervalDays: 30,
      status: "active" as const
    }];

    expect(mergeRecurringPurchases(plaid, history).map((item) => item.merchant)).toEqual([
      "Music Service",
      "Rent Payment"
    ]);
  });
});
