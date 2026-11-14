import type { Transaction } from "../types/portfolio";

export type RecurringPurchase = {
  id: string;
  merchant: string;
  category: "bill" | "subscription";
  monthlyAmount: number;
  lastCharged: string;
  occurrences: number;
  averageIntervalDays: number;
  status: "active" | "inactive";
};

const BILL_TERMS = /\b(rent|mortgage|housing|utility|utilities|electric|electricity|water|sewer|gas bill|insurance|internet|wireless|cell(?:ular)?|phone bill|loan|hoa|property tax|daycare|childcare)\b/i;
const CREDIT_CARD_PAYMENT_TERMS = /\b(credit[ _-]?card[ _-]?payment|card[ _-]?payment|cc[ _-]?payment|visa[ _-]?payment|mastercard[ _-]?payment|amex[ _-]?payment|discover[ _-]?payment|automatic[ _-]?payment.*thank|autopay.*thank|payment.*thank[ _-]?you|thank[ _-]?you.*payment|loan[ _-]?payments[ _-]?credit[ _-]?card[ _-]?payment)\b/i;

export function isCreditCardAutoPayment(transaction: Pick<Transaction, "description" | "category" | "transaction_type">) {
  return CREDIT_CARD_PAYMENT_TERMS.test(
    `${transaction.description} ${transaction.category ?? ""} ${transaction.transaction_type}`
  );
}

function merchantKey(description: string) {
  return description
    .toLowerCase()
    .replace(/\b\d+\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(autopay|automatic|payment|purchase|debit|credit|online|recurring)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function mergeRecurringPurchases(
  plaidItems: RecurringPurchase[],
  historyItems: RecurringPurchase[]
) {
  const merged = new Map<string, RecurringPurchase>();
  for (const item of plaidItems) {
    merged.set(merchantKey(item.merchant), item);
  }
  for (const item of historyItems) {
    const key = merchantKey(item.merchant);
    if (key && !merged.has(key)) merged.set(key, item);
  }
  return [...merged.values()];
}

function recurringGroupKey(transaction: Transaction) {
  const billSignal = `${transaction.description} ${transaction.category ?? ""}`;
  if (BILL_TERMS.test(billSignal)) {
    const category = (transaction.category ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    if (category) return `bill:${category}`;
    const billTerm = billSignal.toLowerCase().match(BILL_TERMS)?.[0]?.replace(/\s+/g, "_");
    if (billTerm) return `bill:${billTerm}`;
  }
  return merchantKey(transaction.description);
}

export function findRecurringPurchases(transactions: Transaction[]): RecurringPurchase[] {
  const groups = new Map<string, Transaction[]>();
  for (const transaction of transactions) {
    if (transaction.amount.amount >= 0) continue;
    if (isCreditCardAutoPayment(transaction)) continue;
    const key = recurringGroupKey(transaction);
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(transaction);
    groups.set(key, group);
  }

  return [...groups.entries()].flatMap(([key, entries]) => {
    const sorted = [...entries].sort((left, right) => left.trade_date.localeCompare(right.trade_date));
    if (sorted.length < 2) return [];
    const intervals = sorted.slice(1).map((entry, index) => {
      const previous = new Date(`${sorted[index].trade_date.slice(0, 10)}T12:00:00`);
      const current = new Date(`${entry.trade_date.slice(0, 10)}T12:00:00`);
      return Math.round((current.getTime() - previous.getTime()) / 86_400_000);
    });
    const averageIntervalDays = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
    const monthly = intervals.every((value) => {
      if (value >= 24 && value <= 38) return true;
      // Allow a missed or delayed month when there are enough observations to
      // establish a monthly cadence, without treating two distant purchases
      // as a subscription.
      if (sorted.length < 3) return false;
      return [2, 3].some((cycles) => {
        const normalized = value / cycles;
        return normalized >= 24 && normalized <= 38;
      });
    }) && averageIntervalDays >= 24 && averageIntervalDays <= 76;
    if (!monthly) return [];
    const amountsInCents = sorted.map((entry) => Math.round(Math.abs(entry.amount.amount) * 100));
    const sameAmount = amountsInCents.every((amount) => amount === amountsInCents[0]);
    const billSignal = sorted.map((entry) => `${entry.description} ${entry.category ?? ""}`).join(" ");
    const isBill = BILL_TERMS.test(billSignal);
    // Fixed-price subscriptions must remain exact so ordinary repeat spending
    // is not mislabeled. Bills such as rent, utilities, and insurance can vary
    // by statement, so retain those when their timing is consistently monthly.
    if (!sameAmount && !isBill) return [];
    const monthlyAmount = sameAmount
      ? amountsInCents[0] / 100
      : amountsInCents.reduce((sum, amount) => sum + amount, 0) / amountsInCents.length / 100;
    const lastChargedDate = new Date(`${sorted[sorted.length - 1].trade_date.slice(0, 10)}T12:00:00`);
    const daysSinceLastCharge = Math.max(0, Math.round((Date.now() - lastChargedDate.getTime()) / 86_400_000));
    return [{
      id: key,
      merchant: sorted[sorted.length - 1].description || key,
      category: isBill ? "bill" as const : "subscription" as const,
      monthlyAmount,
      lastCharged: sorted[sorted.length - 1].trade_date,
      occurrences: sorted.length,
      averageIntervalDays: Math.round(averageIntervalDays),
      status: daysSinceLastCharge <= 90 ? ("active" as const) : ("inactive" as const)
    }];
  }).sort((left, right) => right.monthlyAmount - left.monthlyAmount);
}
