import { useMemo } from "react";
import type { CheckingStatement, Transaction } from "../types/portfolio";
import { ActivityCalendar } from "./ActivityPeriodFilter";
import { formatMoney } from "../lib/format";
import { formatMonthLabel, getCalendarMonthRange, todayDateKey, type ActivityPeriod } from "../lib/activityPeriods";
import { statementCalendarRange, transactionMatchesDateRange } from "../lib/checkingActivity";

type Props = {
  transactions: Transaction[];
  activityPeriod: ActivityPeriod;
  selectedMonth: string | null;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
  selectedQuarter: string | null;
  onSelectQuarter: (quarter: string) => void;
  selectedYear: string | null;
  onSelectYear: (year: string) => void;
  statements: CheckingStatement[];
  selectedStatementId: string | null;
  onSelectStatement: (statementId: string | null) => void;
};

export function CheckingReconciliationPanel({
  transactions,
  activityPeriod,
  selectedMonth,
  selectedDate,
  onSelectDate,
  selectedQuarter,
  onSelectQuarter,
  selectedYear,
  onSelectYear,
  statements,
  selectedStatementId,
  onSelectStatement
}: Props) {
  const selectedStatement = statements.find((statement) => statement.id === selectedStatementId) ?? null;
  const selectedStatementRange = selectedStatement ? statementCalendarRange(selectedStatement) : null;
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
    <section className="checking-reconciliation surface p-4">
      <h2 className="text-base font-semibold text-ink-900">Statement reconciliation</h2>
      <div className="mt-3 flex flex-col gap-1 text-sm">
        <span className="font-medium text-ink-700">
          {activityPeriod === "daily" ? "Day" : activityPeriod === "weekly" ? "Week" : activityPeriod === "quarterly" ? "Quarter" : activityPeriod === "yearly" ? "Year" : "Statement period"}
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
        ) : (
          <select className="checking-statement-period-select border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900" value={selectedStatementId ?? ""} onChange={(event) => onSelectStatement(event.target.value || null)} aria-label="Statement period">
            <option value="">All</option>
            {statements.map((statement) => <option key={statement.id} value={statement.id}>{formatStatementPeriod(statement.period_end)}</option>)}
          </select>
        )}
      </div>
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
  if (kind === "year") return Array.from({ length: 6 }, (_, index) => { const year = new Date().getFullYear() - index; return { value: String(year), label: String(year) }; });
  return Array.from({ length: 8 }, (_, index) => { const date = new Date(); date.setMonth(date.getMonth() - index * 3); const month = date.getMonth(); const quarter = Math.floor(month / 3) + 1; const value = `${date.getFullYear()}-Q${quarter}`; return { value, label: `${value} (${formatMonthLabel(`${date.getFullYear()}-${String((quarter - 1) * 3 + 1).padStart(2, "0")}`)})` }; });
}

function formatStatementPeriod(end: string) {
  const range = getCalendarMonthRange(end.slice(0, 7));
  return `${range.startDate} – ${range.endDate}`;
}
