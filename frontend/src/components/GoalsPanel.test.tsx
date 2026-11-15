import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { GoalsPanel, parseAmount } from "./GoalsPanel";
import type { SavingsGoal } from "../lib/goals";

const noop = () => undefined;

describe("GoalsPanel", () => {
  it("offers templates when there are no goals", () => {
    const html = renderToStaticMarkup(<GoalsPanel goals={[]} onChange={noop} todayKey="2026-11-14" />);
    expect(html).toContain("What are you saving for?");
    expect(html).toContain("Emergency fund");
    expect(html).toContain("Home down payment");
  });

  it("summarizes savings and shows progress and the plan for each goal", () => {
    const goals: SavingsGoal[] = [{
      id: "g", name: "Vacation", target: 3000, targetMonth: "2027-04", monthlyPlan: null, createdAt: "2026-09-01",
      contributions: [{ id: "1", date: "2026-10-01", amount: 1000 }]
    }];
    const html = renderToStaticMarkup(<GoalsPanel goals={goals} onChange={noop} todayKey="2026-11-14" />);
    expect(html).toContain("$1,000</span> saved of");
    expect(html).toContain("33%");
    expect(html).toContain("Save $333.33/month to reach $3,000 by Apr 2027.");
    expect(html).toContain('aria-valuenow="33"');
    expect(html).toContain("In progress");
  });
});

describe("parseAmount", () => {
  it("accepts formatted input and rejects text", () => {
    expect(parseAmount("$1,250.50")).toBe(1250.5);
    expect(parseAmount(" 300 ")).toBe(300);
    expect(Number.isNaN(parseAmount("abc"))).toBe(true);
    expect(Number.isNaN(parseAmount(""))).toBe(true);
  });
});
