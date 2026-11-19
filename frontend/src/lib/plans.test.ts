import { describe, expect, it } from "vitest";
import { annualMonthlyEquivalent, annualSavings, bestAnnualDiscountPercent, subscriptionPlans } from "./plans";

const plan = (id: string) => subscriptionPlans.find((item) => item.id === id)!;

describe("annual plan pricing", () => {
  it("shows the annual price as a monthly figure", () => {
    expect(annualMonthlyEquivalent(plan("plus"))).toBe("$8.25");
    expect(annualMonthlyEquivalent(plan("pro"))).toBe("$16.58");
  });

  it("shows the dollars saved against 12 monthly payments", () => {
    expect(annualSavings(plan("plus"))).toBe("$20.88");
    expect(annualSavings(plan("pro"))).toBe("$40.88");
    expect(annualSavings(plan("basic"))).toBe("$0.00");
  });

  it("keeps the display strings in step with the amounts", () => {
    for (const item of subscriptionPlans) {
      expect(item.price).toBe(`$${item.monthlyAmount}`);
      expect(item.annualPrice).toBe(`$${item.annualAmount}`);
    }
    expect(bestAnnualDiscountPercent()).toBe(17);
  });
});
