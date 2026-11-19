import { describe, expect, it } from "vitest";
import { summarizeSavings } from "./savings";
import type { Transaction } from "../types/portfolio";

const tx = (trade_date: string, amount: number, description: string): Transaction =>
  ({ id: `${trade_date}-${amount}`, trade_date, amount: { amount, currency: "USD" }, description, category: null, transaction_type: "Credit" } as unknown as Transaction);

describe("summarizeSavings edge cases", () => {
  it("handles an account with no activity and no balance", () => {
    const summary = summarizeSavings([], 0, "2026-11-17");
    expect(summary.estimatedApy).toBeNull();
    expect(summary.months).toHaveLength(12);
    for (const month of summary.months) expect(Number.isFinite(month.endingBalance)).toBe(true);
  });

  it("never reports a non-finite APY when interest arrives on a near-zero balance", () => {
    const summary = summarizeSavings([tx("2026-10-31", 0.01, "INTEREST PAYMENT")], 0.01, "2026-11-17");
    expect(summary.estimatedApy === null || Number.isFinite(summary.estimatedApy)).toBe(true);
  });

  it("ignores activity dated in the future", () => {
    const summary = summarizeSavings([tx("2027-03-01", 500, "TRANSFER IN")], 1000, "2026-11-17");
    expect(summary.thisMonth.deposits).toBe(0);
  });
});
