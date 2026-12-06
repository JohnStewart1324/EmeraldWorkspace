/**
 * Welcome questions asked once after sign-up. Ids must match QUESTIONS in
 * app/interfaces/api/routes/onboarding.py, which rejects anything else.
 */
export type OnboardingQuestion = {
  id: "goals" | "accounts" | "current_tool" | "heard_from";
  title: string;
  hint: string;
  multiple: boolean;
  options: Array<{ id: string; label: string }>;
};

export const ONBOARDING_QUESTIONS: OnboardingQuestion[] = [
  {
    id: "goals",
    title: "What would you like Emerald to help with?",
    hint: "Choose all that apply.",
    multiple: true,
    options: [
      { id: "track_investments", label: "Track my investments" },
      { id: "net_worth", label: "See my net worth in one place" },
      { id: "budget", label: "Budget and track spending" },
      { id: "save_goal", label: "Save for a goal" },
      { id: "pay_off_debt", label: "Pay off debt" },
      { id: "retirement", label: "Plan for retirement or FIRE" },
      { id: "replace_app", label: "Replace another money app" },
    ],
  },
  {
    id: "accounts",
    title: "Which accounts do you have?",
    hint: "Choose all that apply.",
    multiple: true,
    options: [
      { id: "brokerage", label: "Brokerage" },
      { id: "retirement", label: "401(k) or IRA" },
      { id: "checking_savings", label: "Checking or savings" },
      { id: "credit_cards", label: "Credit cards" },
      { id: "crypto", label: "Crypto" },
      { id: "loans", label: "Loans or mortgage" },
    ],
  },
  {
    id: "current_tool",
    title: "How do you keep track of your money today?",
    hint: "Choose one.",
    multiple: false,
    options: [
      { id: "spreadsheet", label: "A spreadsheet" },
      { id: "another_app", label: "Another app" },
      { id: "bank_apps", label: "My bank and brokerage apps" },
      { id: "nothing", label: "I don't really track it" },
    ],
  },
  {
    id: "heard_from",
    title: "How did you hear about Emerald?",
    hint: "Choose one.",
    multiple: false,
    options: [
      { id: "reddit", label: "Reddit" },
      { id: "google", label: "Google search" },
      { id: "ai_assistant", label: "An AI assistant like ChatGPT" },
      { id: "friend", label: "A friend or colleague" },
      { id: "social", label: "Social media" },
      { id: "other", label: "Somewhere else" },
    ],
  },
];

/** Readable label for an answer id, for the admin page. */
export function onboardingLabel(questionId: string, optionId: string) {
  return ONBOARDING_QUESTIONS.find((q) => q.id === questionId)?.options.find((o) => o.id === optionId)?.label ?? optionId;
}
