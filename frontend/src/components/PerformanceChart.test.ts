import { describe, expect, it } from "vitest";
import { bucketPerformancePoints } from "./PerformanceChart";
import type { PerformancePoint } from "../types/portfolio";

const points: PerformancePoint[] = [
  { date: "2026-01-05", value: { amount: 100, currency: "USD" } },
  { date: "2026-01-20", value: { amount: 120, currency: "USD" } },
  { date: "2026-02-02", value: { amount: 140, currency: "USD" } },
  { date: "2026-02-18", value: { amount: 160, currency: "USD" } }
];

describe("bucketPerformancePoints", () => {
  it("keeps one latest point per calendar month", () => {
    expect(bucketPerformancePoints(points, "monthly").map((point) => point.date)).toEqual([
      "2026-01-20",
      "2026-02-18"
    ]);
  });

  it("uses explicit weekly buckets instead of raw snapshot spacing", () => {
    expect(bucketPerformancePoints(points, "weekly")).toHaveLength(4);
  });
});
