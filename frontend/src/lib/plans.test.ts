import { describe, expect, it } from "vitest";
import { subscriptionPlans } from "./plans";

describe("subscription plan catalog", () => {
  it("defines Basic, Plus, and Pro in launch order", () => {
    expect(subscriptionPlans.map((plan) => plan.id)).toEqual(["basic", "plus", "pro"]);
    expect(subscriptionPlans.map((plan) => plan.name)).toEqual(["Basic", "Plus", "Pro"]);
  });

  it("keeps Basic intentionally limited and makes Plus the featured upgrade", () => {
    const basic = subscriptionPlans[0];
    const plus = subscriptionPlans[1];

    expect(basic.features).toContain("Up To 2 Manually Imported Accounts");
    expect(basic.features).not.toContain("Unlimited History");
    expect(plus.featured).toBe(true);
    expect(plus.features).toContain("Unlimited History");
    expect(plus.features).toContain("Up To 2 Plaid Linked Accounts");
    expect(subscriptionPlans[2].features).toContain("Up To 6 Plaid Linked Accounts");
  });
});
