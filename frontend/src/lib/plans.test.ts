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

    expect(basic.features).toContain("Up to 2 accounts");
    expect(basic.features).not.toContain("Unlimited history");
    expect(plus.featured).toBe(true);
    expect(plus.features).toContain("Unlimited history");
  });
});
