/**
 * Detect monthly repeating purchases (subscriptions and bills) from
 * transaction history, optionally enriched by Plaid's recurring streams.
 *
 * A charge series counts as monthly when, at the same merchant and a similar
 * amount, consecutive charges land about a month apart (one or two skipped
 * months are tolerated). Price changes are allowed and reported.
 */
import type { RecurringPayment, Transaction } from "../types/portfolio";

export type RecurringCategory = "bill" | "subscription";

export type RecurringCharge = {
  id: string;
  date: string;
  amount: number;
  description: string;
};

export type RecurringPurchase = {
  /** Stable key for preferences: normalized merchant (+ amount bucket when needed). */
  id: string;
  accountId: string | null;
  accountName: string;
  merchant: string;
  category: RecurringCategory;
  /** The current (latest) monthly charge. */
  monthlyAmount: number;
  /** The previous charge when the price changed, else null. */
  previousAmount: number | null;
  firstCharged: string;
  lastCharged: string;
  nextExpected: string;
  /** Usual day of the month the charge posts. */
  usualDay: number;
  occurrences: number;
  status: "active" | "ended";
  /** Newest first. Empty when only Plaid's summary is available. */
  charges: RecurringCharge[];
  source: "history" | "plaid";
};

const BILL_TERMS = /\b(rent|mortgage|housing|utilit(?:y|ies)|electric(?:ity)?|power|energy|water|sewer|trash|waste|gas co|natural gas|insurance|geico|progressive|state farm|allstate|internet|comcast|xfinity|spectrum|verizon|at ?&? ?t|t-mobile|tmobile|wireless|cellular|phone bill|loan|student loan|car payment|auto loan|hoa|property tax|daycare|childcare|tuition)\b/i;
const BILL_CATEGORIES = /^(rent_and_utilities|loan_payments|general_services_insurance|insurance|housing|utilities)/i;
const CREDIT_CARD_PAYMENT_TERMS = /\b(credit[ _-]?card[ _-]?payment|card[ _-]?payment|cc[ _-]?payment|visa[ _-]?payment|mastercard[ _-]?payment|amex[ _-]?payment|discover[ _-]?payment|automatic[ _-]?payment.*thank|autopay.*thank|payment.*thank[ _-]?you|thank[ _-]?you.*payment|loan[ _-]?payments[ _-]?credit[ _-]?card[ _-]?payment)\b/i;
const EXCLUDED_CATEGORIES = /^(transfer_in|transfer_out|loan_payments_credit_card_payment)/i;
const EXCLUDED_DESCRIPTIONS = /\b(atm|cash withdrawal|withdrawal|transfer to|online transfer|internal transfer)\b/i;
// Two monthly charges are enough for well-known subscription services.
const KNOWN_SERVICES = /\b(netflix|spotify|hulu|disney|hbo|max\.com|paramount|peacock|apple|icloud|itunes|google|youtube|prime video|amazon prime|audible|kindle|adobe|microsoft|xbox|playstation|nintendo|dropbox|openai|chatgpt|anthropic|claude|github|notion|canva|patreon|siriusxm|pandora|tidal|nytimes|new york times|wsj|duolingo|headspace|calm|peloton|planet fitness|equinox|crunch|gym|fitness|membership|subscription)\b/i;
const STOP_WORDS = new Set([
  "the", "inc", "llc", "ltd", "co", "corp", "com", "www", "http", "https", "bill", "bills", "payment", "payments",
  "autopay", "auto", "pay", "online", "recurring", "purchase", "debit", "credit", "card", "pos", "ach", "checkcard",
  "authorized", "on", "web", "id", "ref", "us", "usa", "na"
]);
const US_STATES = new Set([
  "al", "ak", "az", "ar", "ca", "co", "ct", "de", "dc", "fl", "ga", "hi", "id", "il", "in", "ia", "ks", "ky", "la", "me",
  "md", "ma", "mi", "mn", "ms", "mo", "mt", "ne", "nv", "nh", "nj", "nm", "ny", "nc", "nd", "oh", "ok", "or", "pa", "ri",
  "sc", "sd", "tn", "tx", "ut", "vt", "va", "wa", "wv", "wi", "wy"
]);
const PROCESSOR_PREFIX =/^(sq|tst|sp|pp|py|paypal|apl|ach|pos|dd|bt|in|wl|wpy|sxm|fs)\s*\*\s*/i;
const GRACE_DAYS = 10;

export function isCreditCardAutoPayment(transaction: Pick<Transaction, "description" | "category" | "transaction_type">) {
  return CREDIT_CARD_PAYMENT_TERMS.test(
    `${transaction.description} ${transaction.category ?? ""} ${transaction.transaction_type}`
  );
}

/** "SQ *BLUE BOTTLE 0423 OAKLAND CA" -> "blue bottle". */
export function merchantKey(description: string) {
  const tokens = description
    .toLowerCase()
    .replace(PROCESSOR_PREFIX, "")
    .replace(/purchase authorized on \d{1,2}\/\d{1,2}/g, " ")
    .replace(/https?:\/\/|www\./g, " ")
    .replace(/\.(com|net|org|io|tv|co)\b/g, " ")
    .replace(/[^a-z0-9&]+/g, " ")
    .split(" ")
    .filter((token) => token && !/\d/.test(token) && !STOP_WORDS.has(token) && token.length > 1);
  // Card descriptors often end in a state code ("NETFLIX.COM ... CA").
  while (tokens.length > 1 && US_STATES.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.slice(0, 3).join(" ");
}

/** True when two merchant keys name the same merchant ("netflix" vs "netflix ca"). */
export function sameMerchant(a: string, b: string) {
  return a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);
}

function titleCase(text: string) {
  return text.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function displayName(key: string, descriptions: string[]) {
  // Plaid supplies clean merchant names ("Netflix"); raw bank text gets tidied.
  const clean = descriptions.find((value) => value.length <= 32 && !/\d{3,}|\*/.test(value));
  // All-caps bank text ("NETFLIX.COM") reads better as the tidied merchant name.
  if (!clean || clean === clean.toUpperCase()) return titleCase(key);
  return clean;
}

type DateParts = { year: number; month: number; day: number };

function parseDate(value: string): DateParts {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return { year, month, day };
}

function dayNumber(value: string) {
  const { year, month, day } = parseDate(value);
  return Math.round(Date.UTC(year, month - 1, day) / 86_400_000);
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function formatParts(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The same usual day in the month after `date` (clamped to month end). */
export function nextMonthlyDate(date: string, usualDay: number) {
  const { year, month } = parseDate(date);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return formatParts(nextYear, nextMonth, Math.min(usualDay, daysInMonth(nextYear, nextMonth)));
}

/** Number of monthly cycles an interval represents, or null when irregular. */
function cyclesFor(intervalDays: number) {
  if (intervalDays >= 24 && intervalDays <= 38) return 1;
  if (intervalDays >= 52 && intervalDays <= 72) return 2;
  if (intervalDays >= 80 && intervalDays <= 100) return 3;
  return null;
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function isBillSignal(text: string, categories: Array<string | null>) {
  return BILL_TERMS.test(text) || categories.some((category) => category && BILL_CATEGORIES.test(category));
}

type Charge = { transaction: Transaction; amount: number };

/** Split one merchant's charges into series of similar amounts (price drift allowed). */
function clusterByAmount(charges: Charge[], bill: boolean) {
  const tolerance = bill ? 0.6 : 0.25;
  const clusters: Charge[][] = [];
  for (const charge of charges) {
    const match = clusters.find((cluster) => {
      const reference = cluster[cluster.length - 1].amount;
      return Math.abs(charge.amount - reference) <= Math.max(1, reference * tolerance);
    });
    if (match) match.push(charge);
    else clusters.push([charge]);
  }
  return clusters;
}

function isMonthlySeries(series: Charge[], knownService: boolean, today: string) {
  if (series.length < 2) return false;
  const intervals = series.slice(1).map((charge, index) =>
    dayNumber(charge.transaction.trade_date) - dayNumber(series[index].transaction.trade_date)
  );
  const cycles = intervals.map(cyclesFor);
  if (cycles.some((value) => value === null)) return false;
  const singleCycles = cycles.filter((value) => value === 1).length;
  if (series.length === 2) {
    // Two charges are only trusted for known services, a month apart, recently.
    const recent = dayNumber(today) - dayNumber(series[1].transaction.trade_date) <= 45;
    return knownService && singleCycles === 1 && recent;
  }
  return singleCycles / intervals.length >= 0.6;
}

export type DetectOptions = {
  today: string;
  accountNames?: Record<string, string>;
};

export function findRecurringPurchases(transactions: Transaction[], options: DetectOptions): RecurringPurchase[] {
  const groups = new Map<string, Charge[]>();
  for (const transaction of transactions) {
    if (transaction.amount.amount >= 0) continue;
    if (isCreditCardAutoPayment(transaction)) continue;
    if (transaction.category && EXCLUDED_CATEGORIES.test(transaction.category)) continue;
    if (EXCLUDED_DESCRIPTIONS.test(transaction.description)) continue;
    const key = merchantKey(transaction.description);
    if (!key) continue;
    const groupKey = `${transaction.account_id ?? ""}|${key}`;
    const group = groups.get(groupKey) ?? [];
    group.push({ transaction, amount: Math.round(Math.abs(transaction.amount.amount) * 100) / 100 });
    groups.set(groupKey, group);
  }

  const results: RecurringPurchase[] = [];
  for (const [groupKey, charges] of groups) {
    const [accountId, key] = groupKey.split("|");
    charges.sort((a, b) => a.transaction.trade_date.localeCompare(b.transaction.trade_date));
    const descriptions = charges.map((charge) => charge.transaction.description);
    const bill = isBillSignal(descriptions.join(" "), charges.map((charge) => charge.transaction.category));
    const knownService = KNOWN_SERVICES.test(`${key} ${descriptions.join(" ")}`);
    const series = clusterByAmount(charges, bill).filter((cluster) => isMonthlySeries(cluster, knownService || bill, options.today));

    for (const cluster of series) {
      const latest = cluster[cluster.length - 1];
      // Report a price change for a few months after it happens.
      const previous = cluster
        .slice(-5, -1)
        .reverse()
        .find((charge) => Math.abs(charge.amount - latest.amount) >= 0.01);
      const usualDay = Math.round(median(cluster.slice(-3).map((charge) => parseDate(charge.transaction.trade_date).day)));
      const nextExpected = nextMonthlyDate(latest.transaction.trade_date, usualDay);
      const ended = dayNumber(options.today) > dayNumber(nextExpected) + GRACE_DAYS;
      results.push({
        // A merchant with two different monthly series needs a distinguishing key.
        id: series.length > 1 ? `${key}#${Math.round(cluster[0].amount)}` : key,
        accountId: accountId || null,
        accountName: options.accountNames?.[accountId] ?? latest.transaction.account_name,
        merchant: displayName(key, [...cluster].reverse().map((charge) => charge.transaction.description)),
        category: bill ? "bill" : "subscription",
        monthlyAmount: latest.amount,
        previousAmount: previous ? previous.amount : null,
        firstCharged: cluster[0].transaction.trade_date.slice(0, 10),
        lastCharged: latest.transaction.trade_date.slice(0, 10),
        nextExpected,
        usualDay,
        occurrences: cluster.length,
        status: ended ? "ended" : "active",
        charges: [...cluster].reverse().map((charge) => ({
          id: charge.transaction.id,
          date: charge.transaction.trade_date.slice(0, 10),
          amount: charge.amount,
          description: charge.transaction.description
        })),
        source: "history"
      });
    }
  }
  return results.sort((a, b) => b.monthlyAmount - a.monthlyAmount);
}

/**
 * Add Plaid's monthly streams: refine the next charge date for series we
 * already detected, and include monthly streams our history window missed.
 */
export function mergePlaidStreams(
  detected: RecurringPurchase[],
  streams: Array<{ accountId: string; accountName: string; payment: RecurringPayment }>,
  today: string
): RecurringPurchase[] {
  const merged = [...detected];
  for (const { accountId, accountName, payment } of streams) {
    if (payment.frequency !== "MONTHLY" || payment.status === "TOMBSTONED") continue;
    const signal = `${payment.merchant} ${payment.description} ${payment.category ?? ""}`;
    if (CREDIT_CARD_PAYMENT_TERMS.test(signal)) continue;
    const key = merchantKey(payment.merchant || payment.description);
    if (!key) continue;
    const existing = merged.findIndex((item) => item.accountId === accountId && sameMerchant(item.id.split("#")[0], key));
    if (existing >= 0) {
      const item = merged[existing];
      if (payment.next_payment_date && payment.next_payment_date >= item.lastCharged && item.status === "active") {
        merged[existing] = { ...item, nextExpected: payment.next_payment_date };
      }
      continue;
    }
    if (payment.occurrences < 2) continue;
    const amount = Math.abs(payment.latest_amount?.amount ?? payment.average_amount.amount);
    const usualDay = parseDate(payment.last_charged).day;
    const nextExpected = payment.next_payment_date ?? nextMonthlyDate(payment.last_charged, usualDay);
    merged.push({
      id: key,
      accountId,
      accountName,
      merchant: payment.merchant || titleCase(key),
      category: isBillSignal(signal, [payment.category]) ? "bill" : "subscription",
      monthlyAmount: Math.round(amount * 100) / 100,
      previousAmount: null,
      firstCharged: payment.first_charged,
      lastCharged: payment.last_charged,
      nextExpected,
      usualDay,
      occurrences: payment.occurrences,
      status: payment.active && dayNumber(today) <= dayNumber(nextExpected) + GRACE_DAYS ? "active" : "ended",
      charges: [],
      source: "plaid"
    });
  }
  return merged.sort((a, b) => b.monthlyAmount - a.monthlyAmount);
}

export function ordinal(day: number) {
  const suffix = day % 100 >= 11 && day % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[day % 10] ?? "th";
  return `${day}${suffix}`;
}

export function daysUntil(date: string, today: string) {
  return dayNumber(date) - dayNumber(today);
}
