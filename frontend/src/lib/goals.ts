/**
 * Savings goals: a target, a running saved balance built from dated
 * contributions, and a plan (either "reach it by a date" or "save a fixed
 * amount each month"). All money math lives here so the UI only renders it.
 */

export type GoalContribution = {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** Positive for money added, negative for a withdrawal. */
  amount: number;
  note?: string;
  /** Money saved before the goal was tracked; not part of any month's progress. */
  kind?: "starting";
};

export type SavingsGoal = {
  id: string;
  name: string;
  target: number;
  /** YYYY-MM: finish by the end of this month. Mutually exclusive with monthlyPlan. */
  targetMonth: string | null;
  /** Fixed monthly amount. Mutually exclusive with targetMonth. */
  monthlyPlan: number | null;
  contributions: GoalContribution[];
  /** YYYY-MM-DD */
  createdAt: string;
};

export type GoalStatus = "complete" | "on_track" | "overdue" | "in_progress" | "no_plan";

export type GoalPlan = {
  saved: number;
  remaining: number;
  /** 0..1 */
  progress: number;
  status: GoalStatus;
  /** Contributions dated in the current month (net of withdrawals). */
  thisMonth: number;
  /** What this month should total to stay on plan; null without a plan. */
  thisMonthTarget: number | null;
  /** Monthly amount needed (date plan) or chosen (monthly plan). */
  monthlyAmount: number | null;
  /** YYYY-MM the goal is expected to be reached; null without a plan. */
  projectedMonth: string | null;
  /** Months remaining including the current one (date plan only). */
  monthsLeft: number | null;
};

export const GOAL_TEMPLATES = [
  { name: "Emergency fund", target: 10000 },
  { name: "Vacation", target: 3000 },
  { name: "New car", target: 15000 },
  { name: "Home down payment", target: 40000 }
] as const;

const cents = (value: number) => Math.round(value * 100) / 100;

export function monthKeyOf(dateKey: string) {
  return dateKey.slice(0, 7);
}

function monthIndex(monthKey: string) {
  const [year, month] = monthKey.split("-").map(Number);
  return year * 12 + (month - 1);
}

export function addMonths(monthKey: string, months: number) {
  const index = monthIndex(monthKey) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function goalSaved(goal: SavingsGoal) {
  return cents(goal.contributions.reduce((total, entry) => total + entry.amount, 0));
}

export function contributedInMonth(goal: SavingsGoal, monthKey: string) {
  return cents(
    goal.contributions
      .filter((entry) => entry.kind !== "starting" && monthKeyOf(entry.date) === monthKey)
      .reduce((total, entry) => total + entry.amount, 0)
  );
}

export function planGoal(goal: SavingsGoal, todayKey: string): GoalPlan {
  const currentMonth = monthKeyOf(todayKey);
  const saved = goalSaved(goal);
  const remaining = cents(Math.max(0, goal.target - saved));
  const progress = goal.target > 0 ? Math.min(1, Math.max(0, saved / goal.target)) : 0;
  const thisMonth = contributedInMonth(goal, currentMonth);
  const base = { saved, remaining, progress, thisMonth };

  if (goal.target > 0 && remaining <= 0) {
    return { ...base, status: "complete", thisMonthTarget: null, monthlyAmount: null, projectedMonth: currentMonth, monthsLeft: null };
  }

  if (goal.targetMonth) {
    const monthsLeft = monthIndex(goal.targetMonth) - monthIndex(currentMonth) + 1;
    if (monthsLeft < 1) {
      return { ...base, status: "overdue", thisMonthTarget: null, monthlyAmount: remaining, projectedMonth: null, monthsLeft: 0 };
    }
    // Money already added this month counts toward this month's share.
    const monthlyAmount = cents((remaining + thisMonth) / monthsLeft);
    return {
      ...base,
      status: thisMonth >= monthlyAmount ? "on_track" : "in_progress",
      thisMonthTarget: monthlyAmount,
      monthlyAmount,
      projectedMonth: goal.targetMonth,
      monthsLeft
    };
  }

  if (goal.monthlyPlan && goal.monthlyPlan > 0) {
    const plan = goal.monthlyPlan;
    const leftThisMonth = Math.max(0, plan - thisMonth);
    const projectedMonth = remaining <= leftThisMonth
      ? currentMonth
      : addMonths(currentMonth, Math.ceil((remaining - leftThisMonth) / plan));
    return {
      ...base,
      status: thisMonth >= Math.min(plan, remaining + thisMonth) ? "on_track" : "in_progress",
      thisMonthTarget: cents(Math.min(plan, remaining + thisMonth)),
      monthlyAmount: plan,
      projectedMonth,
      monthsLeft: null
    };
  }

  return { ...base, status: "no_plan", thisMonthTarget: null, monthlyAmount: null, projectedMonth: null, monthsLeft: null };
}

/** Preview the plan for a goal that is still being created or edited. */
export function previewPlan(
  target: number,
  alreadySaved: number,
  plan: { targetMonth: string | null; monthlyPlan: number | null },
  todayKey: string
) {
  return planGoal(
    {
      id: "preview",
      name: "",
      target,
      targetMonth: plan.targetMonth,
      monthlyPlan: plan.monthlyPlan,
      contributions: alreadySaved ? [{ id: "start", date: todayKey, amount: alreadySaved, kind: "starting" }] : [],
      createdAt: todayKey
    },
    todayKey
  );
}

/** Ids are sent to the API, which accepts letters, digits, dash and underscore. */
export function safeId(value: unknown, fallback: string) {
  const cleaned = String(value ?? "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return cleaned || fallback;
}

/**
 * Read goals saved by either the current or the previous goal format.
 * Empty placeholders (no target and no money recorded) are dropped.
 */
export function normalizeGoals(value: unknown, todayKey: string): SavingsGoal[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): SavingsGoal[] => parseGoal(item, todayKey)).flatMap((goal, index): SavingsGoal[] => {
    const saved = goalSaved(goal);
    if (goal.target <= 0 && saved <= 0) return [];
    return [{
      ...goal,
      id: safeId(goal.id, `goal-${index + 1}`),
      name: goal.name.trim().slice(0, 80) || "Savings goal",
      target: goal.target > 0 ? goal.target : saved
    }];
  });
}

function parseGoal(item: unknown, todayKey: string): SavingsGoal[] {
  {
    if (!item || typeof item !== "object") return [];
    const raw = item as Record<string, unknown>;
    if (!raw.id || typeof raw.name !== "string") return [];

    if (Array.isArray(raw.contributions)) {
      const contributions = raw.contributions.flatMap((entry): GoalContribution[] => {
        if (!entry || typeof entry !== "object") return [];
        const e = entry as Record<string, unknown>;
        const amount = Number(e.amount);
        if (!Number.isFinite(amount) || amount === 0 || typeof e.date !== "string") return [];
        return [{
          id: safeId(e.id, `entry-${String(e.date).replace(/[^0-9]/g, "")}-${Math.abs(Math.round(amount * 100))}`),
          date: e.date,
          amount: cents(amount),
          note: typeof e.note === "string" ? e.note.slice(0, 120) : undefined,
          kind: e.kind === "starting" ? "starting" : undefined
        }];
      });
      const targetMonth = typeof raw.targetMonth === "string" && /^\d{4}-\d{2}$/.test(raw.targetMonth) ? raw.targetMonth : null;
      const monthlyPlan = Number(raw.monthlyPlan) > 0 && !targetMonth ? cents(Number(raw.monthlyPlan)) : null;
      return [{
        id: String(raw.id),
        name: raw.name,
        target: Math.max(0, cents(Number(raw.target) || 0)),
        targetMonth,
        monthlyPlan,
        contributions,
        createdAt: typeof raw.createdAt === "string" ? raw.createdAt : todayKey
      }];
    }

    // Previous format: { amount, startDate, monthlyContribution, contributedThisMonth, contributedMonth }.
    // Only this month's figure was ever kept, so it becomes the starting balance.
    const contributed = Number(raw.contributedThisMonth) || 0;
    const contributedMonth = typeof raw.contributedMonth === "string" ? raw.contributedMonth : monthKeyOf(todayKey);
    const monthly = Number(raw.monthlyContribution) || 0;
    return [{
      id: String(raw.id),
      name: raw.name,
      target: Math.max(0, cents(Number(raw.amount) || 0)),
      targetMonth: null,
      monthlyPlan: monthly > 0 ? cents(monthly) : null,
      contributions: contributed > 0
        ? [{ id: `${raw.id}-migrated`, date: `${contributedMonth}-01`, amount: cents(contributed), note: "Starting balance" }]
        : [],
      createdAt: typeof raw.startDate === "string" ? raw.startDate : todayKey
    }];
  }
}

/** Which goals a change created/updated (by reference) and which it removed. */
export function diffGoals(previous: SavingsGoal[], next: SavingsGoal[]) {
  const before = new Map(previous.map((goal) => [goal.id, goal]));
  const after = new Set(next.map((goal) => goal.id));
  return {
    saves: next.filter((goal) => before.get(goal.id) !== goal),
    deletes: previous.filter((goal) => !after.has(goal.id)).map((goal) => goal.id)
  };
}

/** Browser goals not yet in the account (matched by id), to upload once. */
export function goalsToUpload(stored: SavingsGoal[], pending: SavingsGoal[]) {
  const known = new Set(stored.map((goal) => goal.id));
  return pending.filter((goal) => !known.has(goal.id));
}
