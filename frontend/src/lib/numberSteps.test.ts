import { describe, expect, it } from "vitest";
import { clampStep, dollarStepper, unitStepper } from "./numberSteps";

const up = (v: number) => dollarStepper(v, 1);
const down = (v: number) => dollarStepper(v, -1);

describe("dollarStepper", () => {
  it("moves by $1,000 from $1,000 up", () => {
    expect(up(1100)).toBe(2000);
    expect(down(1100)).toBe(1000);
    expect(up(50000)).toBe(51000);
    expect(down(50000)).toBe(49000);
  });

  it("moves by $100 below $1,000, and steps down from $1,000 to $900", () => {
    expect(down(1000)).toBe(900);
    expect(up(900)).toBe(1000);
    expect(up(950)).toBe(1000);
    expect(down(950)).toBe(900);
    expect(down(100)).toBe(90);
  });

  it("moves by $10, then $1, near zero and never below zero", () => {
    expect(up(10)).toBe(20);
    expect(down(10)).toBe(9);
    expect(up(0)).toBe(1);
    expect(down(1)).toBe(0);
    expect(down(0)).toBe(0);
  });
});

describe("unitStepper and clampStep", () => {
  it("moves percentages and years by one", () => {
    expect(unitStepper(7, 1)).toBe(8);
    expect(unitStepper(4.5, -1)).toBe(3.5);
    expect(unitStepper(35, -1)).toBe(34);
  });

  it("keeps values within the box's limits", () => {
    expect(clampStep(unitStepper(0.5, -1), 0.1, 10)).toBe(0.1);
    expect(clampStep(unitStepper(10, 1), 0.1, 10)).toBe(10);
  });
});
