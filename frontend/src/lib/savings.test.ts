import { describe, expect, it } from "vitest";
import { savingsEntryKind, summarizeSavings } from "./savings";
import type { Transaction } from "../types/portfolio";

const tx = (date: string, amount: number, description: string): Transaction => ({
  id: `${date}-${description}-${amount}`,
  account_id: "savings",
  account_name: "Savings",
  symbol: null,
  transaction_type: amount >= 0 ? "credit" : "debit",
  category: null,
  trade_date: date,
  settle_date: null,
  quantity: null,
  price: null,
  amount: { amount, currency: "USD" },
  fees: { amount: 0, currency: "USD" },
  description
} as unknown as Transaction);

describe("savingsEntryKind", () => {
  it("separates interest from other deposits and withdrawals", () => {
    expect(savingsEntryKind(tx("2026-10-31", 17.12, "Interest Payment"))).toBe("interest");
    expect(savingsEntryKind(tx("2026-10-03", 400, "Online Transfer from CHK ...5498"))).toBe("deposit");
    expect(savingsEntryKind(tx("2026-10-20", -250, "Online Transfer to CHK ...5498"))).toBe("withdrawal");
  });
});

describe("summarizeSavings", () => {
  const history = [
    tx("2026-09-03", 400, "Online Transfer from CHK"),
    tx("2026-09-30", 20, "Interest Payment"),
    tx("2026-10-03", 400, "Online Transfer from CHK"),
    tx("2026-10-20", -250, "Online Transfer to CHK"),
    tx("2026-10-31", 21, "Interest Payment"),
    tx("2026-11-03", 400, "Online Transfer from CHK"),
    tx("2026-11-10", -100, "Online Transfer to CHK"),
    tx("2026-11-12", -50, "Online Transfer to CHK")
  ];
  const summary = summarizeSavings(history, 6000, "2026-11-17");

  it("totals this month's deposits, withdrawals and net savings", () => {
    expect(summary.thisMonth).toMatchObject({ month: "2026-11", deposits: 400, withdrawals: 150, interest: 0, netSaved: 250 });
  });

  it("reconstructs month-end balances back from the current balance", () => {
    const october = summary.months.find((month) => month.month === "2026-10");
    const september = summary.months.find((month) => month.month === "2026-09");
    expect(october?.endingBalance).toBe(6000 - 250);
    expect(september?.endingBalance).toBe(5750 - 171);
  });

  it("totals interest and estimates APY from interest actually paid", () => {
    expect(summary.interestYearToDate).toBe(41);
    expect(summary.interestLast12Months).toBe(41);
    expect(summary.apyMonths).toBe(2);
    // (41 / avg(5579, 5750)) annualized over 2 months is about 4.34%.
    expect(summary.estimatedApy).toBeCloseTo((41 / ((5579 + 5750) / 2)) * 6 * 100, 5);
  });

  it("has no APY without interest history", () => {
    expect(summarizeSavings([tx("2026-11-03", 400, "Deposit")], 400, "2026-11-17").estimatedApy).toBeNull();
  });
});
