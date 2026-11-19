import type { Transaction } from "../types/portfolio";

export type SavingsEntryKind = "interest" | "deposit" | "withdrawal";

export type SavingsMonth = {
  month: string; // YYYY-MM
  deposits: number;
  withdrawals: number; // positive number
  interest: number;
  netSaved: number; // deposits + interest - withdrawals
  endingBalance: number;
};

export type SavingsSummary = {
  balance: number;
  interestThisMonth: number;
  interestYearToDate: number;
  interestLast12Months: number;
  /** Annualized yield implied by interest actually paid, or null without enough history. */
  estimatedApy: number | null;
  apyMonths: number;
  thisMonth: SavingsMonth;
  months: SavingsMonth[]; // oldest first, last 12 calendar months
};

const INTEREST = /\binterest\b|\bapy\b|dividend earned|interest paid|int pymt/i;

export function savingsEntryKind(transaction: Transaction): SavingsEntryKind {
  const amount = transaction.amount.amount;
  if (amount > 0 && (transaction.category === "interest" || INTEREST.test(transaction.description))) return "interest";
  return amount >= 0 ? "deposit" : "withdrawal";
}

function monthKeys(endMonth: string, count: number) {
  const [year, month] = endMonth.split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(year, month - 1 - (count - 1 - index), 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
}

/**
 * Summarize a savings account. Month-end balances are reconstructed backwards
 * from the current balance, so they stay consistent with what the bank reports.
 */
export function summarizeSavings(transactions: Transaction[], currentBalance: number, todayKey: string): SavingsSummary {
  const currentMonth = todayKey.slice(0, 7);
  const keys = monthKeys(currentMonth, 12);
  const byMonth = new Map<string, Transaction[]>();
  for (const transaction of transactions) {
    const key = transaction.trade_date.slice(0, 7);
    byMonth.set(key, [...(byMonth.get(key) ?? []), transaction]);
  }

  // Balance at the end of each month: current balance minus everything after it.
  const months: SavingsMonth[] = keys.map((month) => {
    const entries = byMonth.get(month) ?? [];
    let deposits = 0, withdrawals = 0, interest = 0;
    for (const entry of entries) {
      const kind = savingsEntryKind(entry);
      if (kind === "interest") interest += entry.amount.amount;
      else if (kind === "deposit") deposits += entry.amount.amount;
      else withdrawals += -entry.amount.amount;
    }
    const after = transactions
      .filter((transaction) => transaction.trade_date.slice(0, 7) > month)
      .reduce((sum, transaction) => sum + transaction.amount.amount, 0);
    return { month, deposits, withdrawals, interest, netSaved: deposits + interest - withdrawals, endingBalance: currentBalance - after };
  });

  const year = currentMonth.slice(0, 4);
  const interestOf = (filter: (transaction: Transaction) => boolean) => transactions
    .filter((transaction) => filter(transaction) && savingsEntryKind(transaction) === "interest")
    .reduce((sum, transaction) => sum + transaction.amount.amount, 0);
  const firstWindowMonth = keys[0];
  const interestLast12Months = interestOf((transaction) => transaction.trade_date.slice(0, 7) >= firstWindowMonth);

  // APY: interest over the months that have history, against the average balance.
  const earliest = transactions.reduce<string | null>((min, transaction) => {
    const key = transaction.trade_date.slice(0, 7);
    return min === null || key < min ? key : min;
  }, null);
  const covered = earliest ? months.filter((entry) => entry.month >= earliest && entry.month < currentMonth) : [];
  const coveredInterest = covered.reduce((sum, entry) => sum + entry.interest, 0);
  const averageBalance = covered.length
    ? covered.reduce((sum, entry) => sum + entry.endingBalance, 0) / covered.length
    : 0;
  const estimatedApy = covered.length >= 1 && averageBalance > 0 && coveredInterest > 0
    ? (coveredInterest / averageBalance) * (12 / covered.length) * 100
    : null;

  const thisMonth = months[months.length - 1];
  return {
    balance: currentBalance,
    interestThisMonth: thisMonth.interest,
    interestYearToDate: interestOf((transaction) => transaction.trade_date.startsWith(year)),
    interestLast12Months,
    estimatedApy,
    apyMonths: covered.length,
    thisMonth,
    months
  };
}
