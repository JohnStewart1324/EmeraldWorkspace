import type { Money } from "../types/portfolio";

export function formatMoney(value: Money | number, currency = "USD") {
  const amount = typeof value === "number" ? value : value.amount;
  const resolvedCurrency = typeof value === "number" ? currency : value.currency;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: resolvedCurrency,
    maximumFractionDigits: 2
  }).format(amount);
}

export function formatPercent(value: number) {
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

/** Green for gains, red for losses — use for signed % and P/L amounts. */
export function signedToneClass(value: number) {
  return value >= 0 ? "text-gain" : "text-loss";
}

export function formatQuantity(value: number) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 4
  }).format(value);
}

export function formatDate(value: string | null) {
  if (!value) return "Pending";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value));
}
