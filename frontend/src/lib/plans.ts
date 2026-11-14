export type SubscriptionPlanId = "basic" | "plus" | "pro";

export type SubscriptionPlan = {
  id: SubscriptionPlanId;
  name: string;
  price: string;
  annualPrice: string;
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
    description: "A Simple Way To See The Essentials Of Your Portfolio",
    features: [
      "Portfolio overview",
      "Up To 2 Manually Imported Accounts",
      "5 Statement Imports Per Month",
      "12 Months Of Activity",
      "Data Export"
    ]
  },
  {
    id: "plus",
    name: "Plus",
    price: "$9.99",
    annualPrice: "$99",
    description: "More Room For Your Accounts History And Everyday Insights",
    featured: true,
    features: [
      "Everything In Basic",
      "Up To 10 Total Accounts",
      "Up To 2 Plaid Linked Accounts",
      "25 Statement Imports Per Month",
      "Unlimited History",
      "5 AI Portfolio Analyses Per Month",
      "Standard Email Support"
    ]
  },
  {
    id: "pro",
    name: "Pro",
    price: "$19.99",
    annualPrice: "$199",
    description: "The Complete Workspace For Deeper Portfolio Visibility",
    features: [
      "Everything In Plus",
      "Up To 15 Total Accounts",
      "Up To 6 Plaid Linked Accounts",
      "100 Statement Imports Per Month",
      "Unlimited Emerald AI Prompts 100 Per Day",
      "30 AI Portfolio Analyses Per Month",
      "Advanced Reports And Reconciliation",
      "Priority Email Support"
    ]
  }
];
