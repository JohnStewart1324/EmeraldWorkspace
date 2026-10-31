import { describe, expect, it } from "vitest";
import { getActivityPeriodRange, quarterKeyForMonth } from "./activityPeriods";

describe("getActivityPeriodRange", () => {
  it("uses the Monday through Sunday week containing the selected date", () => {
    expect(getActivityPeriodRange("weekly", new Date("2026-10-22T00:00:00"), null, "2026-09-25"))
      .toEqual({ startDate: "2026-09-21", endDate: "2026-09-27" });
  });

  it("selects an exact calendar quarter", () => {
    expect(getActivityPeriodRange("quarterly", new Date(), null, null, "2026-Q3"))
      .toEqual({ startDate: "2026-07-01", endDate: "2026-09-30" });
  });

  it("selects the complete calendar year", () => {
    expect(getActivityPeriodRange("yearly", new Date(), null, null, null, "2025"))
      .toEqual({ startDate: "2025-01-01", endDate: "2025-12-31" });
  });

  it("maps a clicked month to its containing quarter", () => {
    expect(quarterKeyForMonth("2026-08")).toBe("2026-Q3");
    expect(quarterKeyForMonth("2026-10")).toBe("2026-Q4");
  });
});
