import { describe, expect, it } from "vitest";
import { addMonths, normalizeGoals, planGoal, previewPlan, type SavingsGoal } from "./goals";

const TODAY = "2026-11-14";

function goal(overrides: Partial<SavingsGoal> = {}): SavingsGoal {
  return { id: "g", name: "Vacation", target: 3000, targetMonth: null, monthlyPlan: null, contributions: [], createdAt: "2026-01-01", ...overrides };
}

describe("planGoal", () => {
  it("keeps progress across months instead of resetting it", () => {
    const plan = planGoal(goal({ contributions: [
      { id: "1", date: "2026-09-03", amount: 500 },
      { id: "2", date: "2026-10-03", amount: 500 },
      { id: "3", date: "2026-11-02", amount: 250 }
    ] }), TODAY);
    expect(plan.saved).toBe(1250);
    expect(plan.remaining).toBe(1750);
    expect(plan.progress).toBeCloseTo(1250 / 3000);
    expect(plan.thisMonth).toBe(250);
  });

  it("computes the monthly amount needed to hit a target month, counting this month's deposits", () => {
    const plan = planGoal(goal({ targetMonth: "2027-04", contributions: [
      { id: "1", date: "2026-10-01", amount: 600 },
      { id: "2", date: "2026-11-05", amount: 400 }
    ] }), TODAY);
    // Nov..Apr = 6 months; (remaining 2000 + this month's 400) / 6
    expect(plan.monthsLeft).toBe(6);
    expect(plan.monthlyAmount).toBe(400);
    expect(plan.thisMonthTarget).toBe(400);
    expect(plan.status).toBe("on_track");
    expect(plan.projectedMonth).toBe("2027-04");
  });

  it("projects a finish month from a fixed monthly amount", () => {
    expect(planGoal(goal({ monthlyPlan: 500 }), TODAY).projectedMonth).toBe("2027-04"); // 6 x 500 starting this month
    const partial = planGoal(goal({ monthlyPlan: 500, contributions: [{ id: "1", date: "2026-11-01", amount: 200 }] }), TODAY);
    expect(partial.status).toBe("in_progress");
    expect(partial.thisMonthTarget).toBe(500);
    expect(partial.projectedMonth).toBe("2027-04");
  });

  it("marks reached, overdue and unplanned goals", () => {
    expect(planGoal(goal({ contributions: [{ id: "1", date: "2026-05-01", amount: 3200 }] }), TODAY).status).toBe("complete");
    expect(planGoal(goal({ targetMonth: "2026-10" }), TODAY).status).toBe("overdue");
    expect(planGoal(goal(), TODAY).status).toBe("no_plan");
  });

  it("treats withdrawals as negative contributions", () => {
    const plan = planGoal(goal({ contributions: [
      { id: "1", date: "2026-10-01", amount: 1000 },
      { id: "2", date: "2026-11-01", amount: -300 }
    ] }), TODAY);
    expect(plan.saved).toBe(700);
  });
});

describe("previewPlan", () => {
  it("does not count money already saved as this month's progress", () => {
    const preview = previewPlan(5000, 1000, { targetMonth: "2027-10", monthlyPlan: null }, TODAY);
    expect(preview.saved).toBe(1000);
    expect(preview.thisMonth).toBe(0);
    expect(preview.monthlyAmount).toBeCloseTo(4000 / 12);
    expect(preview.status).toBe("in_progress");
  });
});

describe("normalizeGoals", () => {
  it("migrates the previous goal format without losing the saved amount or plan", () => {
    const [migrated] = normalizeGoals([{
      id: "goal-1", name: "Car", amount: 15000, startDate: "2026-02-01",
      monthlyContribution: 400, contributedThisMonth: 250, contributedMonth: "2026-11"
    }], TODAY);
    expect(migrated.target).toBe(15000);
    expect(migrated.monthlyPlan).toBe(400);
    expect(migrated.targetMonth).toBeNull();
    expect(planGoal(migrated, TODAY).saved).toBe(250);
    expect(migrated.createdAt).toBe("2026-02-01");
  });

  it("drops malformed entries and keeps the current format intact", () => {
    const goals = normalizeGoals([
      null,
      { name: "No id" },
      { id: "g", name: "Trip", target: 2000, targetMonth: "2027-06", monthlyPlan: 100, createdAt: TODAY,
        contributions: [{ id: "a", date: "2026-11-01", amount: 50 }, { id: "b", date: "bad", amount: "x" }, { id: "c", date: "2026-10-01", amount: 25, kind: "starting" }] }
    ], TODAY);
    expect(goals).toHaveLength(1);
    expect(goals[0].monthlyPlan).toBeNull(); // date plan wins; plans are exclusive
    expect(goals[0].contributions.map((entry) => entry.id)).toEqual(["a", "c"]);
    expect(goals[0].contributions[1].kind).toBe("starting");
  });
});

describe("addMonths", () => {
  it("rolls across year boundaries", () => {
    expect(addMonths("2026-11", 2)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
  });
});

import { diffGoals, goalsToUpload, safeId } from "./goals";
import { goalFromPayload, goalToPayload } from "./api";

describe("goal sync helpers", () => {
  const a = goal({ id: "a" });
  const b = goal({ id: "b" });

  it("saves only goals that changed and deletes removed ones", () => {
    const changed = { ...b, name: "Renamed" };
    const added = goal({ id: "c" });
    expect(diffGoals([a, b], [a, changed, added])).toEqual({ saves: [changed, added], deletes: [] });
    expect(diffGoals([a, b], [a])).toEqual({ saves: [], deletes: ["b"] });
  });

  it("uploads browser goals the account does not have yet, once", () => {
    expect(goalsToUpload([a], [a, b]).map((item) => item.id)).toEqual(["b"]);
    expect(goalsToUpload([a, b], [a, b])).toEqual([]);
  });

  it("round-trips through the API format without losing cents or entry types", () => {
    const original = goal({
      id: "trip", targetMonth: "2027-06", target: 3000.5,
      contributions: [
        { id: "s", date: "2026-11-01", amount: 250.25, note: "Starting balance", kind: "starting" },
        { id: "w", date: "2026-11-05", amount: -40 }
      ]
    });
    const payload = goalToPayload(original);
    expect(payload.target).toBe("3000.50");
    expect(payload.contributions[1].amount).toBe("-40.00");
    expect(goalFromPayload(payload)).toEqual(original);
  });
});

describe("browser goal migration for sync", () => {
  it("cleans ids for the API and drops empty placeholders", () => {
    expect(safeId("goal 1/../x", "fallback")).toBe("goal-1-x");
    const goals = normalizeGoals([
      { id: "goal-1", name: "New goal", amount: 0, startDate: TODAY, monthlyContribution: 0, contributedThisMonth: 0, contributedMonth: "2026-11" },
      { id: "goal with spaces", name: "Car", amount: 0, contributedThisMonth: 300, contributedMonth: "2026-11" }
    ], TODAY);
    expect(goals).toHaveLength(1);
    expect(goals[0].id).toBe("goal-with-spaces");
    expect(goals[0].target).toBe(300); // a $0 target with money in it becomes the saved amount
  });
});
