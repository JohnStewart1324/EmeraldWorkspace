import { describe, expect, it } from "vitest";
import { bucketPerformancePoints, isUsTradingDay } from "./PerformanceChart";
import type { PerformancePoint } from "../types/portfolio";

const points: PerformancePoint[] = [
  { date: "2026-01-05", value: { amount: 100, currency: "USD" } },
  { date: "2026-01-20", value: { amount: 120, currency: "USD" } },
  { date: "2026-02-02", value: { amount: 140, currency: "USD" } },
  { date: "2026-02-18", value: { amount: 160, currency: "USD" } }
];

describe("bucketPerformancePoints", () => {
  it("keeps every daily point in the selected one-month range", () => {
    expect(bucketPerformancePoints(points, "1m", new Date("2026-02-18T12:00:00")).map((point) => point.date)).toEqual([
      "2026-01-20",
      "2026-02-02",
      "2026-02-18"
    ]);
  });

  it("filters YTD to the current calendar year while preserving daily points", () => {
    expect(bucketPerformancePoints(points, "ytd", new Date("2026-02-18T12:00:00"))).toHaveLength(4);
  });

  it("supports the two-year Plaid history range", () => {
    expect(bucketPerformancePoints(points, "2y", new Date("2026-02-18T12:00:00"))).toHaveLength(4);
  });

  it("excludes weekends and full-day US market holidays", () => {
    expect(isUsTradingDay(new Date("2026-01-03T00:00:00"))).toBe(false); // Saturday
    expect(isUsTradingDay(new Date("2026-01-19T00:00:00"))).toBe(false); // MLK Day
    expect(isUsTradingDay(new Date("2026-04-03T00:00:00"))).toBe(false); // Good Friday
    expect(isUsTradingDay(new Date("2026-11-26T00:00:00"))).toBe(false); // Thanksgiving
    expect(isUsTradingDay(new Date("2026-11-27T00:00:00"))).toBe(true); // Friday after Thanksgiving
    expect(isUsTradingDay(new Date("2021-12-31T00:00:00"))).toBe(false); // Observed New Year's Day 2022
  });

  it("filters non-trading dates from the selected range", () => {
    const dates = bucketPerformancePoints([
      { date: "2026-01-16", value: { amount: 100, currency: "USD" } },
      { date: "2026-01-17", value: { amount: 101, currency: "USD" } },
      { date: "2026-01-19", value: { amount: 102, currency: "USD" } },
      { date: "2026-01-20", value: { amount: 103, currency: "USD" } }
    ], "1m", new Date("2026-01-20T12:00:00")).map((point) => point.date);
    expect(dates).toEqual(["2026-01-16", "2026-01-20"]);
  });
});
