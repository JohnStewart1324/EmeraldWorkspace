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
    description: "A simple way to see the essentials of your portfolio.",
    features: [
      "Portfolio overview",
      "Up to 2 manually imported accounts",
      "5 statement imports per month",
      "12 months of activity",
      "Data export"
    ]
  },
  {
    id: "plus",
    name: "Plus",
    price: "$9.99",
    annualPrice: "$99",
    description: "More room for your accounts, history, and everyday insights.",
    featured: true,
    features: [
      "Everything in Basic",
      "Up to 10 total accounts",
      "Up to 2 Plaid-linked accounts",
      "25 statement imports per month",
      "Unlimited history",
      "5 AI portfolio analyses per month",
      "Standard email support"
    ]
  },
  {
    id: "pro",
    name: "Pro",
    price: "$19.99",
    annualPrice: "$199",
    description: "The complete workspace for deeper portfolio visibility.",
    features: [
      "Everything in Plus",
      "Up to 15 total accounts",
      "Up to 6 Plaid-linked accounts",
      "100 statement imports per month",
      "Unlimited Emerald AI prompts (100 per day)",
      "30 AI portfolio analyses per month",
      "Advanced reports and reconciliation",
      "Priority email support"
    ]
  }
];
