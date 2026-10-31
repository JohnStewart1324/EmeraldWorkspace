import type { CheckingStatement, Transaction } from "../types/portfolio";
import { getActivityPeriodRange, getCalendarMonthRange, type ActivityPeriod } from "./activityPeriods";

const GROCER_MERCHANT_TERMS = [
  "99 ranch", "aldi", "amazon fresh", "bristol farms", "cardenas", "costco",
  "el super", "farmers market", "farmer market", "food 4 less", "food4less",
  "food lion", "food market", "foods co", "foods", "fresh market", "gelsons",
  "groceries", "grocery outlet", "grocery", "h mart", "heb", "instacart",
  "kroger", "lidl", "market basket", "meijer", "neighborhood market", "northgate",
  "pavilions", "publix", "ralphs", "safeway", "sams club", "seafood market",
  "smart final", "sprouts", "stater bros", "super king", "super market",
  "supermarket", "trader joe", "trader joes", "vallarta", "vons", "wegmans",
  "whole foods", "winco", "market"
];

const DINING_MERCHANT_TERMS = [
  "arby s", "arbys", "bagel", "bakery", "bar and grill", "bar grill", "barbecue",
  "bbq", "bistro", "bjs", "bj s", "boba", "breakfast", "brew co", "brew works",
  "brewery", "brewhouse", "brewpub", "brew", "brunch", "burger king", "burger",
  "burrito", "cafe rio", "cafe", "cantina", "cava", "chick fil a", "chicken",
  "chipotle", "chinese", "coffee", "culvers", "dairy queen", "deli", "din tai fung",
  "diner", "dominos", "donut", "donuts", "doordash", "dumpling", "dunkin",
  "dutch bros", "eatery", "eats", "el pollo", "espresso", "five guys", "food truck",
  "food", "fried chicken", "fro yo", "gastropub", "gelato", "grill", "grubhub",
  "hibachi", "ice cream", "in n out", "indian", "italian", "izakaya",
  "jack in the box", "jersey mikes", "juice", "kfc", "kitchen", "little caesars",
  "matcha", "mcdonald", "mediterranean", "mexican", "noodle", "pancake",
  "panda express", "panera", "papa john", "papa johns", "pastry", "patisserie",
  "pho", "pizza", "pizzeria", "poke", "popeyes", "postmates", "pub", "raising canes",
  "ramen", "restaurant", "resto", "sandwich", "seafood", "shake shack", "smoothie",
  "sonic", "sports bar", "starbucks", "steakhouse", "steak", "subway", "sushi",
  "sweetgreen", "taco", "tacos", "taproom", "taqueria", "tavern", "tea",
  "teriyaki", "thai", "uber eats", "waffle", "wendy s", "wendys", "whataburger",
  "wine bar", "wings", "wingstop", "yogurt"
];

const TAX_TERMS = [
  "tax", "taxes", "tax payment", "tax pymt", "taxpymt", "tax refund", "tax return",
  "tax withholding", "tax service", "irs", "eftps", "franchise tax", "property tax",
  "income tax", "estimated tax", "quarterly tax", "sales tax", "use tax", "state tax",
  "county tax", "city tax", "tax board"
];

function collapsePossessives(value: string) {
  return value.split(" ").reduce<string[]>((tokens, token) => {
    if (token === "s" && tokens.length > 0 && tokens[tokens.length - 1].length > 1) {
      tokens[tokens.length - 1] += "s";
    } else {
      tokens.push(token);
    }
    return tokens;
  }, []).join(" ");
}

function normalizedDescription(description: string) {
  const collapsed = collapsePossessives(
    description.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  );
  return ` ${collapsed} `;
}

function includesMerchantTerm(description: string, term: string) {
  const normalizedTerm = collapsePossessives(term.replace(/[^a-z0-9]+/g, " ").trim());
  if (!normalizedTerm) return false;
  return description.includes(` ${normalizedTerm} `);
}

/**
 * Retains imported categories and fills gaps in legacy "Personal" entries from
 * merchant text. This provides immediate corrections for already-imported data
 * while the server categorizer handles new imports.
 */
export function resolvedCheckingCategory(transaction: Transaction) {
  const suppliedCategory = transaction.category?.toLowerCase().trim();
  const description = normalizedDescription(transaction.description);
  if (TAX_TERMS.some((term) => includesMerchantTerm(description, term))) {
    return "taxes";
  }
  if (suppliedCategory && suppliedCategory !== "other" && suppliedCategory !== "personal") {
    return suppliedCategory;
  }
  if (transaction.amount.amount >= 0) {
    return suppliedCategory ?? "credit";
  }

  if (GROCER_MERCHANT_TERMS.some((term) => includesMerchantTerm(description, term))) {
    return "groceries";
  }
  if (DINING_MERCHANT_TERMS.some((term) => includesMerchantTerm(description, term))) {
    return "eating_out";
  }
  return suppliedCategory ?? "other";
}

function transactionDateKeys(transaction: Transaction) {
  return [transaction.trade_date, transaction.settle_date].filter(
    (value): value is string => Boolean(value)
  ).map((value) => value.slice(0, 10));
}

export function transactionMatchesDateRange(
  transaction: Transaction,
  startDate: string,
  endDate: string
) {
  return transactionDateKeys(transaction).some(
    (date) => date >= startDate && date <= endDate
  );
}

export function selectCheckingActivity(
  transactions: Transaction[],
  statement: CheckingStatement | null,
  period: ActivityPeriod,
  month: string | null,
  selectedDate: string | null = null
) {
  const range = statement
    ? statementCalendarRange(statement)
    : getActivityPeriodRange(period, new Date(), month, selectedDate);
  return range
    ? transactions.filter((transaction) => transactionMatchesDateRange(transaction, range.startDate, range.endDate))
    : transactions;
}

export function statementCalendarRange(statement: CheckingStatement) {
  return getCalendarMonthRange(statement.period_end.slice(0, 7));
}

export function categorySpending(transactions: Transaction[]) {
  const grouped = new Map<string, Transaction[]>();
  for (const transaction of transactions) {
    if (transaction.amount.amount >= 0) continue;
    const key = resolvedCheckingCategory(transaction);
    const entries = grouped.get(key) ?? [];
    entries.push(transaction);
    grouped.set(key, entries);
  }
  return [...grouped.entries()].map(([category, entries]) => ({
    category,
    amount: entries.reduce((sum, transaction) => sum - transaction.amount.amount, 0),
    transactions: [...entries].sort((left, right) => right.trade_date.localeCompare(left.trade_date))
  })).sort((left, right) => right.amount - left.amount);
}
