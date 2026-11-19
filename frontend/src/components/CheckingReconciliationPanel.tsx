import { useMemo, useState } from "react";
import type { CheckingStatement, Transaction } from "../types/portfolio";
import { ActivityCalendar } from "./ActivityPeriodFilter";
import { formatMoney } from "../lib/format";
import { formatMonthLabel, todayDateKey, type ActivityMonthOption, type ActivityPeriod } from "../lib/activityPeriods";
import { statementCalendarRange, statementPeriodRange, transactionMatchesDateRange } from "../lib/checkingActivity";

type Props = {
  transactions: Transaction[];
  activityPeriod: ActivityPeriod;
  selectedMonth: string | null;
  availableMonths: ActivityMonthOption[];
  onSelectMonth: (month: string | null) => void;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
  selectedQuarter: string | null;
  onSelectQuarter: (quarter: string) => void;
  selectedYear: string | null;
  onSelectYear: (year: string) => void;
  statements: CheckingStatement[];
  selectedStatementId: string | null;
  onSelectStatement: (statementId: string | null) => void;
  accountKind?: "checking" | "credit_card" | "liability";
  exactStatementPeriod?: boolean;
};

export function CheckingReconciliationPanel({
  transactions,
  activityPeriod,
  selectedMonth,
  availableMonths,
  onSelectMonth,
  selectedDate,
  onSelectDate,
  selectedQuarter,
  onSelectQuarter,
  selectedYear,
  onSelectYear,
  statements,
  selectedStatementId,
  onSelectStatement,
  accountKind = "checking",
  exactStatementPeriod = false
}: Props) {
  const [monthMenuOpen, setMonthMenuOpen] = useState(false);
  const isCreditCard = accountKind === "credit_card";
  const isLiability = accountKind === "liability";
  const recentCreditStatements = useMemo(
    () => [...statements].sort((left, right) => right.period_end.localeCompare(left.period_end)),
    [statements]
  );
  const monthsByYear = useMemo(() => {
    const groups = new Map<string, ActivityMonthOption[]>();
    for (const month of availableMonths) {
      const year = month.id.slice(0, 4);
      const group = groups.get(year) ?? [];
      group.push(month);
      groups.set(year, group);
    }
    return [...groups.entries()].sort(([left], [right]) => right.localeCompare(left));
  }, [availableMonths]);
  const selectedStatement = (isCreditCard ? recentCreditStatements : statements)
    .find((statement) => statement.id === selectedStatementId) ?? null;
  const selectedMonthStatement = isCreditCard && selectedMonth
    ? recentCreditStatements.find((statement) => statement.period_end.startsWith(selectedMonth)) ?? null
    : null;
  const selectedStatementRange = selectedStatement ? (exactStatementPeriod ? statementPeriodRange(selectedStatement) : statementCalendarRange(selectedStatement)) : null;
  const reconciliationTransactions = useMemo(() => selectedStatement
    ? transactions.filter((transaction) => transactionMatchesDateRange(
        transaction,
        selectedStatementRange!.startDate,
        selectedStatementRange!.endDate
      ))
    : [], [selectedStatement, selectedStatementRange, transactions]);
  const transactionNet = reconciliationTransactions.reduce((sum, transaction) => sum + transaction.amount.amount, 0);
  const outflows = reconciliationTransactions.reduce((sum, transaction) => sum + (transaction.amount.amount < 0 ? -transaction.amount.amount : 0), 0);
  const inflows = reconciliationTransactions.reduce((sum, transaction) => sum + (transaction.amount.amount > 0 ? transaction.amount.amount : 0), 0);
  const matches = selectedStatement ? Math.abs(transactionNet - selectedStatement.balance_change) < 0.01 : false;

  return (
    <section className={`checking-reconciliation surface p-4${selectedStatement || (isCreditCard && selectedMonth) ? " has-details" : ""}`}>
      <h2 className="text-base font-semibold text-ink-900">{isCreditCard || isLiability ? "Activity period" : "Statement reconciliation"}</h2>
      {/* On stacked layouts this picker shows under the period buttons instead. */}
      <div className="reconciliation-date-picker mt-3 flex flex-col gap-1 text-sm">
        <span className="font-medium text-ink-700">
          {activityPeriod === "daily" ? "Day" : activityPeriod === "weekly" ? "Week" : activityPeriod === "quarterly" ? "Quarter" : activityPeriod === "yearly" ? "Year" : isCreditCard || isLiability ? "Month" : "Statement period"}
        </span>
        {activityPeriod === "daily" || activityPeriod === "weekly" ? (
          <ActivityCalendar
            selectedDate={selectedDate ?? todayDateKey()}
            mode={activityPeriod}
            onSelectDate={(date) => {
              onSelectDate(date);
            }}
          />
        ) : activityPeriod === "quarterly" ? (
          <select className="border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900" value={selectedQuarter ?? ""} onChange={(event) => onSelectQuarter(event.target.value)} aria-label="Activity quarter">
            {periodOptions("quarter").map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        ) : activityPeriod === "yearly" ? (
          <select className="border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900" value={selectedYear ?? ""} onChange={(event) => onSelectYear(event.target.value)} aria-label="Activity year">
            {periodOptions("year").map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        ) : isCreditCard || isLiability ? (
          <div className="checking-month-picker">
            <button
              type="button"
              className="checking-month-picker-trigger border border-ink-200 bg-white px-3 py-2 text-left text-sm text-ink-900"
              aria-expanded={monthMenuOpen}
              aria-haspopup="listbox"
              onClick={() => setMonthMenuOpen((open) => !open)}
            >
              {selectedMonth ? formatMonthLabel(selectedMonth) : "All"}
              <span aria-hidden="true">⌄</span>
            </button>
            {monthMenuOpen ? (
              <div className="checking-month-picker-menu border border-ink-200 bg-ink-50" role="listbox" aria-label="Activity month">
                <button type="button" role="option" aria-selected={!selectedMonth} onClick={() => { onSelectMonth(null); setMonthMenuOpen(false); }}>All</button>
                {monthsByYear.map(([year, months]) => (
                  <div key={year}>
                    <div className="checking-month-picker-year">{year}</div>
                    {months.map((month) => (
                      <button key={month.id} type="button" role="option" aria-selected={selectedMonth === month.id} onClick={() => { onSelectMonth(month.id); setMonthMenuOpen(false); }}>
                        {formatMonthLabel(month.id).replace(` ${year}`, "")}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <select className="checking-statement-period-select border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900" value={selectedMonth ?? ""} onChange={(event) => onSelectMonth(event.target.value || null)} aria-label="Activity month">
            <option value="">All</option>
            {monthsByYear.map(([year, months]) => (
              <optgroup key={year} label={year}>
                {months.map((month) => (
                  <option key={month.id} value={month.id}>{formatMonthLabel(month.id).replace(` ${year}`, "")}</option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
      </div>
      {isCreditCard && selectedMonth ? (
        <div className="mt-4 rounded border border-ink-200 bg-ink-50 p-3 text-sm">
          <span className="block text-[10px] uppercase tracking-wide text-ink-500">Minimum payment</span>
          <strong className="mt-1 block text-base text-ink-900">
            {selectedMonthStatement?.minimum_payment != null
              ? formatMoney({ amount: selectedMonthStatement.minimum_payment, currency: "USD" })
              : "Not available for this month"}
          </strong>
          <span className="mt-1 block text-xs text-ink-500">Shown only for the selected month.</span>
        </div>
      ) : null}
      {selectedStatement ? (
        <div className="mt-4 grid grid-cols-2 gap-2 text-xs text-ink-600">
          <ReconciliationMetric label="Beginning" value={selectedStatement.beginning_balance} />
          <ReconciliationMetric label="Ending" value={selectedStatement.ending_balance} />
          <ReconciliationMetric label="Net spending" value={selectedStatement.net_spending} />
          <ReconciliationMetric label="Imported net" value={transactionNet} detail={matches ? "Matches PDF" : "Mismatch"} />
          <div className="col-span-2 flex flex-wrap gap-3 pt-1">
            <span>Outflows {formatMoney({ amount: outflows, currency: "USD" })}</span>
            <span>Inflows {formatMoney({ amount: inflows, currency: "USD" })}</span>
          </div>
        </div>
      ) : null}
    </section>
  );
}
function ReconciliationMetric({ label, value, detail }: { label: string; value: number; detail?: string }) {
  return <div className="rounded border border-ink-200 bg-ink-50 p-2"><span className="block text-[10px] uppercase tracking-wide text-ink-500">{label}</span><strong className="mt-1 block text-sm text-ink-900">{formatMoney({ amount: value, currency: "USD" })}</strong>{detail ? <span className="mt-1 block text-[10px] text-ink-500">{detail}</span> : null}</div>;
}
function periodOptions(kind: "quarter" | "year") {
  if (kind === "year") return Array.from({ length: 3 }, (_, index) => { const year = new Date().getFullYear() - index; return { value: String(year), label: String(year) }; });
  return Array.from({ length: 8 }, (_, index) => { const date = new Date(); date.setMonth(date.getMonth() - index * 3); const month = date.getMonth(); const quarter = Math.floor(month / 3) + 1; const value = `${date.getFullYear()}-Q${quarter}`; return { value, label: `${value} (${formatMonthLabel(`${date.getFullYear()}-${String((quarter - 1) * 3 + 1).padStart(2, "0")}`)})` }; });
}
