export type SubscriptionPlanId = "basic" | "plus" | "pro";

export type SubscriptionPlan = {
  id: SubscriptionPlanId;
  name: string;
  price: string;
  annualPrice: string;
  /** Price per month on monthly billing, in dollars. */
  monthlyAmount: number;
  /** Price per year on annual billing, in dollars. */
  annualAmount: number;
  description: string;
  featured?: boolean;
  features: string[];
};

/**
 * Public launch catalog. Checkout and server-side entitlements will consume
 * these same plan IDs once billing is connected.
 */
export const subscriptionPlans: SubscriptionPlan[] = [
  {
    id: "basic",
    name: "Basic",
    price: "$0",
    annualPrice: "$0",
    monthlyAmount: 0,
    annualAmount: 0,
    description: "A Simple Way To See The Essentials Of Your Portfolio",
    features: [
      "Portfolio overview",
      "Up To 2 Manually Imported Accounts",
      "5 Statement Imports Per Month",
      "1 Savings Goal",
      "Data Export (CSV PDF JSON)"
    ]
  },
  {
    id: "plus",
    name: "Plus",
    price: "$9.99",
    annualPrice: "$99",
    monthlyAmount: 9.99,
    annualAmount: 99,
    description: "More Room For Your Accounts Imports And Everyday Insights",
    featured: true,
    features: [
      "Everything In Basic",
      "Up To 10 Total Accounts",
      "Up To 2 Plaid Linked Accounts",
      "Unlimited Statement Imports",
      "20 Emerald AI Prompts Per Day",
      "5 AI Portfolio Analyses Per Month",
      "Unlimited Savings Goals",
      "Emailed Portfolio Reports"
    ]
  },
  {
    id: "pro",
    name: "Pro",
    price: "$19.99",
    annualPrice: "$199",
    monthlyAmount: 19.99,
    annualAmount: 199,
    description: "The Complete Workspace For Deeper Portfolio Visibility",
    features: [
      "Everything In Plus",
      "Unlimited Total Accounts",
      "Up To 8 Plaid Linked Accounts",
      "100 Emerald AI Prompts Per Day",
      "30 AI Portfolio Analyses Per Month",
      "Detailed Excel Exports"
    ]
  }
];

const dollars = (value: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);

/** Annual billing shown as a monthly figure, e.g. $99 a year is $8.25 a month. */
export function annualMonthlyEquivalent(plan: SubscriptionPlan): string {
  return dollars(Math.round((plan.annualAmount / 12) * 100) / 100);
}

/** Dollars saved per year by paying annually instead of 12 monthly payments. */
export function annualSavingsAmount(plan: SubscriptionPlan): number {
  return Math.max(0, Math.round((plan.monthlyAmount * 12 - plan.annualAmount) * 100) / 100);
}

export function annualSavings(plan: SubscriptionPlan): string {
  return dollars(annualSavingsAmount(plan));
}

/** The best whole-percent discount across paid plans, for the billing toggle. */
export function bestAnnualDiscountPercent(plans: SubscriptionPlan[] = subscriptionPlans): number {
  return Math.max(
    0,
    ...plans
      .filter((plan) => plan.monthlyAmount > 0)
      .map((plan) => Math.floor((annualSavingsAmount(plan) / (plan.monthlyAmount * 12)) * 100))
  );
}

/** New Plus and Pro subscriptions start with a free trial (server: billing.TRIAL_DAYS). */
export const TRIAL_DAYS = 14;
