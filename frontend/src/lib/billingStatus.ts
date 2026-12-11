import type { BillingSubscription } from "./api";
import { subscriptionPlans } from "./plans";

function longDate(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

/**
 * One plain sentence about where the paid subscription stands: a trial and when it
 * converts, a renewal date, a cancellation, or a failed payment. Null for Basic.
 */
export function billingStatusText(subscription: BillingSubscription | null): string | null {
  if (!subscription || subscription.plan_id === "basic") return null;
  const plan = subscriptionPlans.find((candidate) => candidate.id === subscription.plan_id);
  if (!plan) return null;
  const date = subscription.current_period_end ? longDate(subscription.current_period_end) : null;
  const price = subscription.interval === "year" ? `${plan.annualPrice} a year` : `${plan.price} a month`;
  switch (subscription.status) {
    case "trialing":
      if (!date) return `You're on a free ${plan.name} trial.`;
      return subscription.cancel_at_period_end
        ? `Your free ${plan.name} trial ends on ${date}. It's cancelled, so you won't be charged.`
        : `Your free ${plan.name} trial ends on ${date}. Your card will then be charged ${price} unless you cancel before that date.`;
    case "active":
      if (!date) return null; // A complimentary plan has no renewal date.
      return subscription.cancel_at_period_end
        ? `Your ${plan.name} plan is cancelled and ends on ${date}.`
        : `Your ${plan.name} plan renews on ${date} at ${price}.`;
    case "past_due":
      return `Your last ${plan.name} payment didn't go through. Update your card in Manage billing to keep ${plan.name}.`;
    default:
      return null;
  }
}
