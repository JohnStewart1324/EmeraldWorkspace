import type { PlanUsage } from "../lib/api";

type Row = { label: string; used: number; limit: number | null; unlimitedText: string };

/** "2 of 2 accounts", "3 of 5 imports this month" for the user's current plan. */
export function PlanUsageSummary({ usage }: { usage: PlanUsage }) {
  const rows: Row[] = [
    { label: "Accounts", used: usage.accounts.used, limit: usage.accounts.limit, unlimitedText: "Unlimited" },
    {
      label: "Statement imports this month",
      used: usage.statement_imports.used,
      limit: usage.statement_imports.limit,
      unlimitedText: "Unlimited"
    }
  ];
  if (usage.ai_analyses.limit !== null) {
    rows.push({
      label: "AI portfolio analyses this month",
      used: usage.ai_analyses.used,
      limit: usage.ai_analyses.limit,
      unlimitedText: ""
    });
  }
  return (
    <dl className="plan-usage-summary" aria-label="Plan usage">
      {rows.map((row) => {
        const full = row.limit !== null && row.used >= row.limit;
        return (
          <div key={row.label} className={full ? "is-full" : undefined}>
            <dt>{row.label}</dt>
            <dd>{row.limit === null ? `${row.used} · ${row.unlimitedText}` : `${row.used} of ${row.limit}`}</dd>
          </div>
        );
      })}
    </dl>
  );
}
