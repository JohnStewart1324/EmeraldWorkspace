import { describe, expect, it, vi } from "vitest";
import { buildMonthlyActivity } from "./CheckingActivityPanel";
import type { CheckingStatement, Transaction } from "../types/portfolio";

function transaction(id: string, tradeDate: string, amount: number): Transaction {
  return {
    id,
    account_name: "Demo checking",
    symbol: null,
    transaction_type: "checking_activity",
    category: "income",
    trade_date: tradeDate,
    settle_date: null,
    quantity: null,
    price: null,
    amount: { amount, currency: "USD" },
    fees: { amount: 0, currency: "USD" },
    description: id
  };
}

describe("buildMonthlyActivity", () => {
  it("shows positive net income above zero instead of inverting it as spending", () => {
    const activity = buildMonthlyActivity([
      transaction("paycheck", "2026-04-03", 4200),
      transaction("groceries", "2026-04-05", -1040.41)
    ], [], "2026-04", true);

    expect(activity).toEqual([expect.objectContaining({ id: "2026-04", amount: 3159.59, selected: true })]);
  });

  it("normalizes a statement net-spending value to the same cash-flow convention", () => {
    const statement: CheckingStatement = {
      id: "statement", account_id: "checking", source_file_name: "statement.pdf",
      period_start: "2026-04-01", period_end: "2026-04-30", beginning_balance: 1000,
      ending_balance: 1300, transaction_count: 2, transaction_net: 300, balance_change: 300,
      net_spending: -300, reconciled: true
    };

    const activity = buildMonthlyActivity([], [statement], null, false);
    expect(activity).toEqual([expect.objectContaining({ id: "2026-04", amount: 300 })]);
  });

  it("fills the monthly chart to a twelve-month window when requested", () => {
    // The window ends at the current month, so pin "today" to keep the test date-independent.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 15));
    const activity = buildMonthlyActivity([
      transaction("paycheck", "2026-10-03", 4200)
    ], [], null, false, 12);

    expect(activity).toHaveLength(12);
    expect(activity[activity.length - 1]?.id).toBe("2026-11");
    expect(activity.find((entry) => entry.id === "2026-10")?.amount).toBe(4200);
    vi.useRealTimers();
  });
});

describe("buildMonthlyActivity month boundaries", () => {
  it("uses a month's own transactions, not a statement that spans two months", () => {
    const statement: CheckingStatement = {
      id: "oct-nov", account_id: "checking", source_file_name: "statement.pdf",
      period_start: "2026-10-16", period_end: "2026-11-15", beginning_balance: 1000,
      ending_balance: 500, transaction_count: 2, transaction_net: -500, balance_change: -500,
      net_spending: 500, reconciled: true
    };
    const activity = buildMonthlyActivity([
      transaction("late-october", "2026-10-20", -400),
      transaction("november", "2026-11-05", -100)
    ], [statement], null, false);

    expect(activity.find((entry) => entry.id === "2026-10")?.amount).toBe(-400);
    expect(activity.find((entry) => entry.id === "2026-11")?.amount).toBe(-100);
  });
});
