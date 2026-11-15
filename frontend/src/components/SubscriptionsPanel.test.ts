import { describe, expect, it } from "vitest";
import { orderRecurringRows } from "./SubscriptionsPanel";

const row = (name: string, status: "active" | "ended", nextExpected: string, lastCharged: string, monthlyAmount = 10) =>
  ({ name, status, nextExpected, lastCharged, monthlyAmount });

describe("orderRecurringRows", () => {
  it("lists every active charge before every inactive one, with no category split", () => {
    const { active, inactive } = orderRecurringRows([
      row("Gym (ended)", "ended", "2026-09-17", "2026-08-17"),
      row("Rent", "active", "2026-12-01", "2026-11-01", 1650),
      row("Netflix", "active", "2026-11-14", "2026-10-14"),
      row("Spotify (ended)", "ended", "2026-11-03", "2026-10-03"),
      row("Electric", "active", "2026-11-20", "2026-10-20", 88)
    ]);
    expect(active.map((item) => item.name)).toEqual(["Netflix", "Electric", "Rent"]); // soonest next charge first
    expect(inactive.map((item) => item.name)).toEqual(["Spotify (ended)", "Gym (ended)"]); // most recently charged first
  });
});
