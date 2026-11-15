import { describe, expect, it } from "vitest";
import { calculateFire } from "./FirePanel";

const base = { age: 35, assets: 0, savings: 1000, spending: 4800, income: 0, returnRate: 0, inflation: 0, withdrawal: 4, horizon: 20 };
describe("FIRE projection", () => {
  it("calculates the target and monthly time to reach it", () => {
    const result = calculateFire(base);
    expect(result.target).toBe(120000);
    expect(result.months).toBe(120);
    expect(result.balance).toBe(240000);
  });
  it("recognizes an already funded target and subtracts retirement income", () => {
    const result = calculateFire({ ...base, assets: 70000, income: 2400 });
    expect(result.target).toBe(60000);
    expect(result.months).toBe(0);
  });
  it("reports an unmet target and adjusts growth for inflation", () => {
    const result = calculateFire({ ...base, assets: 100000, savings: 0, spending: 10000, returnRate: 5, inflation: 5, horizon: 10 });
    expect(result.months).toBeNull();
    expect(result.balance).toBeCloseTo(100000);
  });
});
