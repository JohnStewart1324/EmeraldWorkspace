import { useMemo, useState, type FormEvent } from "react";
import { Check, Minus, Pencil, Plus, Target, Trash2, X } from "lucide-react";
import { formatDate } from "../lib/format";
import { todayDateKey } from "../lib/activityPeriods";
import {
  GOAL_TEMPLATES,
  addMonths,
  monthKeyOf,
  planGoal,
  previewPlan,
  type GoalPlan,
  type SavingsGoal
} from "../lib/goals";

type GoalsPanelProps = {
  goals: SavingsGoal[];
  onChange: (goals: SavingsGoal[]) => void;
  todayKey?: string;
  /** True until the signed-in user's goals have loaded. */
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  /** How many goals the plan allows (Basic: 1); null means unlimited. */
  goalLimit?: number | null;
  /** Opens the plans screen when the goal limit is reached. */
  onUpgrade?: () => void;
};

type PlanBy = "date" | "monthly";
type Draft = {
  name: string;
  target: string;
  alreadySaved: string;
  planBy: PlanBy;
  targetMonth: string;
  monthly: string;
};

const STATUS_LABELS: Record<GoalPlan["status"], string> = {
  complete: "Complete",
  on_track: "On track",
  overdue: "Past target date",
  in_progress: "In progress",
  no_plan: "No plan yet"
};

export function money(amount: number) {
  const formatted = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(amount);
  return formatted.replace(/\.00$/, "");
}

export function monthLabel(monthKey: string) {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleString("en-US", { month: "short", year: "numeric" });
}

/** Accepts "1,250", "$1250.50", " 300 ". Returns NaN when not a number. */
export function parseAmount(value: string) {
  const cleaned = value.replace(/[$,\s]/g, "");
  if (!cleaned) return NaN;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : NaN;
}

function newId(prefix: string) {
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

function emptyDraft(todayKey: string, template?: { name: string; target: number }): Draft {
  return {
    name: template?.name ?? "",
    target: template ? String(template.target) : "",
    alreadySaved: "",
    planBy: "date",
    targetMonth: addMonths(monthKeyOf(todayKey), 11),
    monthly: ""
  };
}

function draftFromGoal(goal: SavingsGoal, todayKey: string): Draft {
  return {
    name: goal.name,
    target: String(goal.target),
    alreadySaved: "",
    planBy: goal.monthlyPlan ? "monthly" : "date",
    targetMonth: goal.targetMonth ?? addMonths(monthKeyOf(todayKey), 11),
    monthly: goal.monthlyPlan ? String(goal.monthlyPlan) : ""
  };
}

function describePlan(plan: GoalPlan, target: number) {
  if (plan.status === "complete") return `Goal reached. ${money(plan.saved)} saved.`;
  if (plan.status === "overdue") return `${money(plan.remaining)} still to go. Pick a new target date to get a fresh plan.`;
  if (plan.status === "no_plan") return "Choose a target date or a monthly amount to see your plan.";
  if (plan.monthsLeft !== null && plan.monthlyAmount !== null && plan.projectedMonth) {
    return `Save ${money(plan.monthlyAmount)}/month to reach ${money(target)} by ${monthLabel(plan.projectedMonth)}.`;
  }
  if (plan.monthlyAmount !== null && plan.projectedMonth) {
    return `At ${money(plan.monthlyAmount)}/month you'll reach ${money(target)} in ${monthLabel(plan.projectedMonth)}.`;
  }
  return "";
}

export function GoalsPanel({ goals, onChange, todayKey = todayDateKey(), loading = false, error = null, onRetry, goalLimit = null, onUpgrade }: GoalsPanelProps) {
  const [editor, setEditor] = useState<{ goalId: string | null; draft: Draft } | null>(null);
  const atGoalLimit = goalLimit !== null && goals.length >= goalLimit;
  const plans = useMemo(
    () => new Map(goals.map((goal) => [goal.id, planGoal(goal, todayKey)])),
    [goals, todayKey]
  );
  const totalSaved = goals.reduce((total, goal) => total + (plans.get(goal.id)?.saved ?? 0), 0);
  const totalTarget = goals.reduce((total, goal) => total + goal.target, 0);
  const monthlyTotal = goals.reduce((total, goal) => {
    const plan = plans.get(goal.id);
    return plan && plan.status !== "complete" && plan.monthlyAmount ? total + plan.monthlyAmount : total;
  }, 0);

  function saveDraft(draft: Draft) {
    const target = parseAmount(draft.target);
    const plan = draft.planBy === "date"
      ? { targetMonth: draft.targetMonth, monthlyPlan: null }
      : { targetMonth: null, monthlyPlan: parseAmount(draft.monthly) };
    if (editor?.goalId) {
      onChange(goals.map((goal) => goal.id === editor.goalId
        ? { ...goal, name: draft.name.trim(), target, ...plan }
        : goal));
    } else {
      const saved = parseAmount(draft.alreadySaved);
      onChange([...goals, {
        id: newId("goal"),
        name: draft.name.trim(),
        target,
        ...plan,
        contributions: saved > 0
          ? [{ id: newId("entry"), date: todayKey, amount: saved, note: "Starting balance", kind: "starting" }]
          : [],
        createdAt: todayKey
      }]);
    }
    setEditor(null);
  }

  function updateGoal(id: string, update: (goal: SavingsGoal) => SavingsGoal) {
    onChange(goals.map((goal) => goal.id === id ? update(goal) : goal));
  }

  return (
    <section className="surface p-5" aria-labelledby="budget-goals-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="budget-goals-title" className="text-base font-semibold text-ink-900">Savings goals</h2>
          {goals.length > 0 ? (
            <p className="mt-1 text-sm text-ink-500">
              <span className="font-semibold tabular-nums text-ink-900">{money(totalSaved)}</span> saved of{" "}
              <span className="tabular-nums">{money(totalTarget)}</span> across {goals.length} {goals.length === 1 ? "goal" : "goals"}
              {monthlyTotal > 0 ? <> · <span className="tabular-nums">{money(monthlyTotal)}</span>/month planned</> : null}
            </p>
          ) : (
            <p className="mt-1 text-sm text-ink-500">Set a target, choose a deadline or monthly amount, and track every deposit.</p>
          )}
        </div>
        {!editor && !loading && !atGoalLimit ? (
          <button type="button" className="command-button h-9 px-3" onClick={() => setEditor({ goalId: null, draft: emptyDraft(todayKey) })}>
            <Plus size={15} aria-hidden="true" /> New goal
          </button>
        ) : null}
      </div>

      {!editor && !loading && atGoalLimit ? (
        <div className="goal-upgrade mt-4 flex flex-wrap items-center justify-between gap-2 border border-ink-200 bg-ink-50 px-3 py-2 text-sm">
          <span className="text-ink-700">
            Basic includes {goalLimit === 1 ? "one goal" : `${goalLimit} goals`}. Plus and Pro include unlimited goals.
          </span>
          {onUpgrade ? (
            <button type="button" className="secondary-button h-8 px-3 text-xs" onClick={onUpgrade}>View plans</button>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="goal-confirm mt-4 flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm" role="alert">
          <span>{error}</span>
          {onRetry ? <button type="button" className="secondary-button h-8 px-3 text-xs" onClick={onRetry}>Retry</button> : null}
        </div>
      ) : null}

      {loading ? (
        <p className="mt-4 text-sm text-ink-500" aria-live="polite">Loading your goals…</p>
      ) : null}

      {editor ? (
        <GoalEditor
          key={editor.goalId ?? "new"}
          initial={editor.draft}
          isEdit={Boolean(editor.goalId)}
          todayKey={todayKey}
          onCancel={() => setEditor(null)}
          onSave={saveDraft}
        />
      ) : null}

      {goals.length > 0 ? (
        <div className="mt-4 grid gap-3 xl:grid-cols-2">
          {goals.map((goal) => (
            <GoalCard
              key={goal.id}
              goal={goal}
              plan={plans.get(goal.id)!}
              todayKey={todayKey}
              onEdit={() => setEditor({ goalId: goal.id, draft: draftFromGoal(goal, todayKey) })}
              onDelete={() => onChange(goals.filter((item) => item.id !== goal.id))}
              onAddEntry={(amount) => updateGoal(goal.id, (current) => ({
                ...current,
                contributions: [...current.contributions, { id: newId("entry"), date: todayKey, amount }]
              }))}
              onRemoveEntry={(entryId) => updateGoal(goal.id, (current) => ({
                ...current,
                contributions: current.contributions.filter((entry) => entry.id !== entryId)
              }))}
            />
          ))}
        </div>
      ) : !editor && !loading && !error ? (
        <div className="goal-empty mt-4 px-4 py-6 text-center">
          <Target size={22} className="mx-auto text-ink-500" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-ink-900">What are you saving for?</p>
          <p className="mt-1 text-sm text-ink-500">Start from an idea or create your own.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {GOAL_TEMPLATES.map((template) => (
              <button
                key={template.name}
                type="button"
                className="secondary-button h-8 px-3 text-xs"
                onClick={() => setEditor({ goalId: null, draft: emptyDraft(todayKey, template) })}
              >
                {template.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

type GoalEditorProps = {
  initial: Draft;
  isEdit: boolean;
  todayKey: string;
  onSave: (draft: Draft) => void;
  onCancel: () => void;
};

function GoalEditor({ initial, isEdit, todayKey, onSave, onCancel }: GoalEditorProps) {
  const [draft, setDraft] = useState(initial);
  const [touched, setTouched] = useState(false);
  const set = (update: Partial<Draft>) => setDraft((current) => ({ ...current, ...update }));

  const target = parseAmount(draft.target);
  const alreadySaved = draft.alreadySaved.trim() ? parseAmount(draft.alreadySaved) : 0;
  const monthly = parseAmount(draft.monthly);
  const errors = {
    name: !draft.name.trim() ? "Give your goal a name." : null,
    target: !(target > 0) ? "Enter a target amount greater than $0." : null,
    alreadySaved: Number.isNaN(alreadySaved) || alreadySaved < 0 ? "Enter a valid amount, or leave it blank." : null,
    monthly: draft.planBy === "monthly" && !(monthly > 0) ? "Enter how much you'll save each month." : null
  };
  const valid = !Object.values(errors).some(Boolean);
  const preview = target > 0
    ? previewPlan(
        target,
        Number.isNaN(alreadySaved) ? 0 : alreadySaved,
        draft.planBy === "date"
          ? { targetMonth: draft.targetMonth, monthlyPlan: null }
          : { targetMonth: null, monthlyPlan: monthly > 0 ? monthly : null },
        todayKey
      )
    : null;
  const currentMonth = monthKeyOf(todayKey);
  const monthOptions = useMemo(() => {
    const upcoming = Array.from({ length: 120 }, (_, index) => addMonths(currentMonth, index));
    // Keep a passed target visible when editing, so the form shows the real value.
    return initial.targetMonth < currentMonth ? [initial.targetMonth, ...upcoming] : upcoming;
  }, [currentMonth, initial.targetMonth]);

  function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (valid) onSave(draft);
  }

  const fieldError = (message: string | null) => touched && message
    ? <span className="mt-1 block text-xs font-medium normal-case tracking-normal text-loss">{message}</span>
    : null;

  return (
    <form className="goal-editor mt-4 p-4" onSubmit={submit} noValidate aria-label={isEdit ? "Edit goal" : "New goal"}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="goal-label sm:col-span-2">Goal name
          <input autoFocus value={draft.name} onChange={(event) => set({ name: event.target.value })} placeholder="e.g. Emergency fund" className="goal-input" maxLength={60} />
          {fieldError(errors.name)}
        </label>
        <label className="goal-label">Target amount
          <span className="goal-money-input">
            <span aria-hidden="true">$</span>
            <input inputMode="decimal" value={draft.target} onChange={(event) => set({ target: event.target.value })} placeholder="5,000" />
          </span>
          {fieldError(errors.target)}
        </label>
        {!isEdit ? (
          <label className="goal-label">Already saved <span className="goal-optional">optional</span>
            <span className="goal-money-input">
              <span aria-hidden="true">$</span>
              <input inputMode="decimal" value={draft.alreadySaved} onChange={(event) => set({ alreadySaved: event.target.value })} placeholder="0" />
            </span>
            {fieldError(errors.alreadySaved)}
          </label>
        ) : null}
      </div>

      <fieldset className="mt-4">
        <legend className="goal-label">How do you want to plan?</legend>
        <div className="goal-segmented mt-1" role="radiogroup">
          {([["date", "Reach it by a date"], ["monthly", "Save a set amount monthly"]] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={draft.planBy === value}
              className={draft.planBy === value ? "is-active" : undefined}
              onClick={() => set({ planBy: value })}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {draft.planBy === "date" ? (
            <label className="goal-label">Reach by
              <select value={draft.targetMonth} onChange={(event) => set({ targetMonth: event.target.value })} className="goal-input">
                {monthOptions.map((month) => (
                  <option key={month} value={month}>{monthLabel(month)}{month < currentMonth ? " (passed)" : ""}</option>
                ))}
              </select>
            </label>
          ) : (
            <label className="goal-label">Monthly amount
              <span className="goal-money-input">
                <span aria-hidden="true">$</span>
                <input inputMode="decimal" value={draft.monthly} onChange={(event) => set({ monthly: event.target.value })} placeholder="250" />
              </span>
              {fieldError(errors.monthly)}
            </label>
          )}
        </div>
      </fieldset>

      {preview && preview.status !== "no_plan" ? (
        <p className="goal-preview mt-4" aria-live="polite">{describePlan(preview, target)}</p>
      ) : null}

      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="secondary-button h-9 px-3" onClick={onCancel}>Cancel</button>
        <button type="submit" className="command-button h-9 px-3" disabled={touched && !valid}>
          {isEdit ? "Save changes" : "Create goal"}
        </button>
      </div>
    </form>
  );
}

type GoalCardProps = {
  goal: SavingsGoal;
  plan: GoalPlan;
  todayKey: string;
  onEdit: () => void;
  onDelete: () => void;
  onAddEntry: (amount: number) => void;
  onRemoveEntry: (entryId: string) => void;
};

function GoalCard({ goal, plan, onEdit, onDelete, onAddEntry, onRemoveEntry }: GoalCardProps) {
  const [entryMode, setEntryMode] = useState<"add" | "withdraw" | null>(null);
  const [entryAmount, setEntryAmount] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);

  const amount = parseAmount(entryAmount);
  const entryError = !entryAmount.trim()
    ? null
    : !(amount > 0)
      ? "Enter an amount greater than $0."
      : entryMode === "withdraw" && amount > plan.saved
        ? `You can withdraw up to ${money(plan.saved)}.`
        : null;
  // Newest first; entries on the same day keep the order they were added.
  const history = goal.contributions
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date) || b.index - a.index)
    .map(({ entry }) => entry);
  const visibleHistory = showAllHistory ? history : history.slice(0, 3);
  const percent = Math.round(plan.progress * 100);

  function submitEntry(event: FormEvent) {
    event.preventDefault();
    if (!(amount > 0) || entryError) return;
    onAddEntry(entryMode === "withdraw" ? -amount : amount);
    setEntryAmount("");
    setEntryMode(null);
  }

  return (
    <article className={`goal-card p-4${plan.status === "complete" ? " is-complete" : ""}`} aria-label={goal.name}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-ink-900">{goal.name}</h3>
          <span className={`goal-status goal-status-${plan.status}`}>
            {plan.status === "complete" ? <Check size={12} aria-hidden="true" /> : null}
            {STATUS_LABELS[plan.status]}
          </span>
        </div>
        <div className="flex shrink-0 items-center">
          <button type="button" className="goal-icon-button" onClick={onEdit} aria-label={`Edit ${goal.name}`} title="Edit goal">
            <Pencil size={14} aria-hidden="true" />
          </button>
          <button type="button" className="goal-icon-button hover:text-loss" onClick={() => setConfirmDelete(true)} aria-label={`Delete ${goal.name}`} title="Delete goal">
            <Trash2 size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {confirmDelete ? (
        <div className="goal-confirm mt-3 flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm" role="alert">
          <span>Delete this goal and its history?</span>
          <span className="flex gap-2">
            <button type="button" className="secondary-button h-8 px-3 text-xs" onClick={() => setConfirmDelete(false)}>Keep</button>
            <button type="button" className="goal-danger-button h-8 px-3 text-xs" onClick={onDelete}>Delete</button>
          </span>
        </div>
      ) : null}

      <div className="mt-3 flex items-baseline justify-between gap-2">
        <p className="text-sm text-ink-600">
          <span className="text-lg font-semibold tabular-nums text-ink-900">{money(plan.saved)}</span> of{" "}
          <span className="tabular-nums">{money(goal.target)}</span>
        </p>
        <span className="text-sm font-semibold tabular-nums text-ink-700">{percent}%</span>
      </div>
      <div
        className="goal-progress mt-2"
        role="progressbar"
        aria-label={`${goal.name} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span style={{ width: `${percent}%` }} />
      </div>

      <p className="mt-3 text-sm text-ink-600">{describePlan(plan, goal.target)}</p>

      {plan.thisMonthTarget !== null && plan.status !== "complete" ? (
        <div className="mt-2 flex items-center gap-2 text-xs text-ink-500">
          <span className="whitespace-nowrap">This month</span>
          <div className="goal-progress goal-progress-small flex-1" aria-hidden="true">
            <span style={{ width: `${Math.min(100, plan.thisMonthTarget > 0 ? (plan.thisMonth / plan.thisMonthTarget) * 100 : 100)}%` }} />
          </div>
          <span className="whitespace-nowrap tabular-nums">{money(Math.max(0, plan.thisMonth))} / {money(plan.thisMonthTarget)}</span>
        </div>
      ) : null}

      {entryMode ? (
        <form className="mt-3 flex flex-wrap items-start gap-2" onSubmit={submitEntry}>
          <span className="goal-money-input min-w-0 flex-1">
            <span aria-hidden="true">$</span>
            <input
              autoFocus
              inputMode="decimal"
              value={entryAmount}
              onChange={(event) => setEntryAmount(event.target.value)}
              placeholder={entryMode === "withdraw" ? "Amount to withdraw" : "Amount to add"}
              aria-label={entryMode === "withdraw" ? `Amount to withdraw from ${goal.name}` : `Amount to add to ${goal.name}`}
            />
          </span>
          <button type="submit" className="command-button h-9 px-3" disabled={!(amount > 0) || Boolean(entryError)}>
            {entryMode === "withdraw" ? "Withdraw" : "Add"}
          </button>
          <button type="button" className="secondary-button h-9 px-3" onClick={() => { setEntryMode(null); setEntryAmount(""); }}>Cancel</button>
          {entryError ? <span className="w-full text-xs font-medium text-loss">{entryError}</span> : null}
        </form>
      ) : plan.status !== "complete" || plan.saved > 0 ? (
        <div className="mt-3 flex gap-2">
          {plan.status !== "complete" ? (
            <button type="button" className="command-button h-8 px-3 text-xs" onClick={() => setEntryMode("add")}>
              <Plus size={13} aria-hidden="true" /> Add money
            </button>
          ) : null}
          {plan.saved > 0 ? (
            <button type="button" className="secondary-button h-8 px-3 text-xs" onClick={() => setEntryMode("withdraw")}>
              <Minus size={13} aria-hidden="true" /> Withdraw
            </button>
          ) : null}
        </div>
      ) : null}

      {history.length > 0 ? (
        <div className="mt-3 border-t border-ink-200 pt-2">
          <ul className="space-y-1">
            {visibleHistory.map((entry) => (
              <li key={entry.id} className="goal-history-row flex items-center justify-between gap-2 text-xs">
                <span className="text-ink-500">{formatDate(entry.date)}{entry.note ? ` · ${entry.note}` : ""}</span>
                <span className="flex items-center gap-1">
                  <span className={`tabular-nums font-semibold ${entry.amount < 0 ? "text-loss" : "text-ink-900"}`}>
                    {entry.amount < 0 ? "−" : "+"}{money(Math.abs(entry.amount))}
                  </span>
                  <button type="button" className="goal-icon-button h-6 w-6" onClick={() => onRemoveEntry(entry.id)} aria-label={`Remove ${money(Math.abs(entry.amount))} entry from ${formatDate(entry.date)}`} title="Remove entry">
                    <X size={12} aria-hidden="true" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {history.length > 3 ? (
            <button type="button" className="mt-1 text-xs font-semibold text-primary-500 hover:underline" onClick={() => setShowAllHistory((value) => !value)}>
              {showAllHistory ? "Show less" : `Show all ${history.length} entries`}
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
