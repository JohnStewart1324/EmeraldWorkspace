import type { CheckingStatement, Transaction } from "../types/portfolio";
import { getActivityPeriodRange, getCalendarMonthRange, type ActivityDateRange, type ActivityPeriod } from "./activityPeriods";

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

const SHOPPING_MERCHANT_TERMS = [
  "amazon", "apple store", "best buy", "costco", "dollar general", "dollar tree",
  "ebay", "etsy", "gamestop", "home depot", "ikea", "kohls", "lowes", "macys",
  "marshalls", "newegg", "nordstrom", "old navy", "poshmark", "ross", "sephora",
  "target", "tj maxx", "ulta", "walmart", "wayfair", "zappos", "zara"
];

// Plaid can return several merchant-category names that the UI intentionally
// presents as the same Personal bucket. Normalize those keys before grouping
// so one import cannot create several visually identical rows.
const PERSONAL_CATEGORY_ALIASES = new Set([
  "personal",
  "other",
  "miscellaneous",
  "uncategorized",
  "general",
  "general_merchandise",
  "non_category",
  "non_category_spend",
  "service"
]);
const SUPPORTED_CATEGORY_KEYS = new Set([
  "groceries",
  "gas",
  "eating_out",
  "retail",
  "travel",
  "bills_utilities",
  "housing",
  "rent",
  "healthcare",
  "entertainment",
  "fitness",
  "automotive",
  "transfer",
  "zelle",
  "cash_withdrawal",
  "taxes",
  "income",
  "refund",
  "credit"
]);
const SHOPPING_CATEGORY_ALIASES = new Set(["shops", "shopping", "shopping_and_retail", "general_merchandise"]);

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
  const isCreditCardPayment = (
    includesMerchantTerm(description, "payment") && (
      includesMerchantTerm(description, "credit card") ||
      includesMerchantTerm(description, "card payment") ||
      includesMerchantTerm(description, "cardmember")
    )
  ) || includesMerchantTerm(description, "autopay");
  if (isCreditCardPayment || suppliedCategory === "credit_card_payment") {
    return "transfer";
  }
  if (suppliedCategory && SHOPPING_CATEGORY_ALIASES.has(suppliedCategory)) {
    return "retail";
  }
  if (suppliedCategory === "rent") {
    return "housing";
  }
  if (
    suppliedCategory &&
    !PERSONAL_CATEGORY_ALIASES.has(suppliedCategory) &&
    SUPPORTED_CATEGORY_KEYS.has(suppliedCategory)
  ) {
    return suppliedCategory;
  }
  if (
    transaction.category?.trim() &&
    suppliedCategory &&
    !PERSONAL_CATEGORY_ALIASES.has(suppliedCategory)
  ) {
    return transaction.category.trim();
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
  if (SHOPPING_MERCHANT_TERMS.some((term) => includesMerchantTerm(description, term))) {
    return "retail";
  }
  return "other";
}

function transactionDateKeys(transaction: Transaction) {
  return [transaction.trade_date, transaction.settle_date].filter(
    (value): value is string => Boolean(value)
  ).map((value) => value.slice(0, 10));
}

export function compareTransactionsNewestFirst(left: Transaction, right: Transaction) {
  return right.trade_date.localeCompare(left.trade_date)
    || (right.settle_date ?? "").localeCompare(left.settle_date ?? "")
    || Math.abs(right.amount.amount) - Math.abs(left.amount.amount)
    || left.description.localeCompare(right.description)
    || left.id.localeCompare(right.id);
}

export function transactionMatchesDateRange(
  transaction: Transaction,
  startDate: string,
  endDate: string
) {
  // A single-day view also shows payments that settle that day. Any longer
  // period (week, month, quarter, year) counts a transaction only on its
  // posting date, so it lands in exactly one month: an Oct 31 purchase that
  // settles Nov 2 is October spending, not October and November.
  if (startDate === endDate) {
    return transactionDateKeys(transaction).some((date) => date === startDate);
  }
  const posted = transaction.trade_date.slice(0, 10);
  return posted >= startDate && posted <= endDate;
}

export function selectCheckingActivity(
  transactions: Transaction[],
  statement: CheckingStatement | null,
  period: ActivityPeriod,
  month: string | null,
  selectedDate: string | null = null,
  selectedCustomRange: ActivityDateRange | null = null,
  exactStatementPeriod = false
) {
  const range = statement
    ? exactStatementPeriod ? statementPeriodRange(statement) : statementCalendarRange(statement)
    : getActivityPeriodRange(period, new Date(), month, selectedDate, null, null, selectedCustomRange);
  const filtered = range
    ? transactions.filter((transaction) => transactionMatchesDateRange(transaction, range.startDate, range.endDate))
    : [...transactions];
  return filtered.sort(compareTransactionsNewestFirst);
}

export function statementPeriodRange(statement: CheckingStatement) {
  return { startDate: statement.period_start, endDate: statement.period_end };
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
    transactions: [...entries].sort(compareTransactionsNewestFirst)
  })).sort((left, right) => right.amount - left.amount);
}
