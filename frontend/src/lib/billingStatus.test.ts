import { describe, expect, it } from "vitest";
import type { BillingSubscription } from "./api";
import { billingStatusText } from "./billingStatus";

const base: BillingSubscription = {
  plan_id: "plus",
  status: "trialing",
  interval: "month",
  current_period_end: "2026-12-25T18:00:00+00:00",
  cancel_at_period_end: false,
};

describe("billingStatusText", () => {
  it("says when a trial converts and what it will cost", () => {
    expect(billingStatusText(base)).toBe(
      "Your free Plus trial ends on December 25, 2026. Your card will then be charged $9.99 a month unless you cancel before that date."
    );
  });

  it("says a cancelled trial will not be charged", () => {
    expect(billingStatusText({ ...base, cancel_at_period_end: true })).toContain("you won't be charged");
  });

  it("describes renewals, cancellations and failed payments", () => {
    expect(billingStatusText({ ...base, status: "active", plan_id: "pro", interval: "year" })).toBe(
      "Your Pro plan renews on December 25, 2026 at $199 a year."
    );
    expect(billingStatusText({ ...base, status: "active", cancel_at_period_end: true })).toBe(
      "Your Plus plan is cancelled and ends on December 25, 2026."
    );
    expect(billingStatusText({ ...base, status: "past_due" })).toContain("didn't go through");
  });

  it("says nothing for Basic or a complimentary plan", () => {
    expect(billingStatusText({ ...base, plan_id: "basic", status: "inactive" })).toBeNull();
    expect(billingStatusText({ ...base, status: "active", current_period_end: null })).toBeNull();
  });
});
