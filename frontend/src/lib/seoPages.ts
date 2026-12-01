/**
 * Public pages written for what people search for ("Mint alternative", "dividend tracker").
 * Each is served at its own address, listed in public/sitemap.xml, and linked from the footer.
 * Competitor facts were checked in December 2026; keep CHECKED_DATE current when they change.
 */

export const CHECKED_DATE = "December 2026";

export type SeoSection = { heading: string; paragraphs?: string[]; bullets?: string[] };
export type ComparisonRow = { label: string; emerald: string; other: string };

export type SeoPage = {
  path: string;
  /** Browser tab and search result title (" — Emerald Workspace" is added). */
  title: string;
  /** Search result summary, about 150 characters. */
  description: string;
  eyebrow: string;
  heading: string;
  intro: string;
  /** Name of the product compared with, for the table header. */
  competitor?: string;
  comparison?: ComparisonRow[];
  sections: SeoSection[];
  /** Short name used in the footer and "related" links. */
  linkLabel: string;
};

const EMERALD_PRICE = "Free Basic plan; Plus $9.99/month or $99/year; Pro $19.99/month or $199/year";
const IMPORT_BANKS = "Fidelity, Chase, Schwab, Vanguard, E*TRADE, Bank of America, Wells Fargo and Capital One";

export const seoPages: SeoPage[] = [
  {
    path: "/mint-alternative",
    linkLabel: "Mint Alternative",
    title: "A Mint Alternative With A Free Plan",
    description: "Mint shut down in 2024. Emerald is a free-to-start replacement that tracks spending, budgets, investments and net worth, with or without linking your bank.",
    eyebrow: "Mint Alternative",
    heading: "Looking For A Mint Replacement?",
    intro: "Intuit shut Mint down in March 2024 and pointed users to Credit Karma, which doesn't do budgeting the way Mint did. Emerald brings the Mint essentials back into one calm workspace: spending by category, budgets, subscriptions, savings and your investments, with a free plan to start.",
    sections: [
      {
        heading: "What Mint Users Usually Miss",
        bullets: [
          "Every account in one place: checking, savings and brokerage balances together",
          "Spending sorted into categories automatically, with the ability to correct them",
          "A monthly budget and a clear view of where the money went",
          "Recurring charges and subscriptions found without hunting through statements",
          "Net worth and investment performance over time",
        ],
      },
      {
        heading: "How Emerald Covers Them",
        paragraphs: [
          "Emerald shows income, spending and transfers month by month with categories you can fix, a budget built around your pay, subscription tracking that flags price changes, savings goals, and a portfolio view of your holdings, allocation and gains.",
          `You choose how data gets in. Upload CSV, OFX or QFX exports from ${IMPORT_BANKS}, with no bank login shared, or on Plus and Pro connect eligible accounts through Plaid so balances stay up to date.`,
        ],
      },
      {
        heading: "What It Costs",
        paragraphs: [
          `${EMERALD_PRICE}. Basic is free with no card required and covers two imported accounts and five statement imports a month, which is enough to see whether it fits before you pay for anything.`,
        ],
      },
      {
        heading: "What Emerald Doesn't Do",
        paragraphs: [
          "Emerald doesn't offer credit scores, loans or credit card offers, and it never moves money. It is a tracking and educational tool, not a financial adviser.",
        ],
      },
    ],
  },
  {
    path: "/compare/empower",
    linkLabel: "Emerald vs Empower",
    competitor: "Empower",
    title: "Emerald vs Empower (Personal Capital)",
    description: "Emerald vs Empower's free dashboard: how they compare on price, bank linking, budgeting, investment tracking and privacy, checked December 2026.",
    eyebrow: "Comparison",
    heading: "Emerald vs Empower",
    intro: "Empower's dashboard (formerly Personal Capital) is free and strong at investment tracking, and it is paid for by Empower's wealth management business. Emerald is a subscription tracker with a free plan that never sells advice, and it works even if you don't want to link your accounts.",
    comparison: [
      { label: "Price", emerald: EMERALD_PRICE, other: "Dashboard is free; advisory services charge an annual fee on assets (starting at 0.89%) for clients with $100,000 or more" },
      { label: "Linking accounts", emerald: "Optional. Upload statement files instead, or link through Plaid on Plus and Pro", other: "At least one account must be linked to start; manual accounts can be added afterwards" },
      { label: "Statement file import", emerald: `CSV, OFX and QFX from ${IMPORT_BANKS}`, other: "Not the main way in; the dashboard is built around linked accounts" },
      { label: "Investment tracking", emerald: "Holdings, allocation, performance and gains", other: "Holdings, allocation, performance and fee analysis" },
      { label: "Budgeting", emerald: "Monthly budget, categories you can correct, subscriptions and savings goals", other: "Budgeting and cash-flow tools" },
      { label: "Business model", emerald: "Plan subscriptions only; no advisory sales", other: "Free tools lead to paid wealth management offers" },
    ],
    sections: [
      {
        heading: "Choose Empower If",
        bullets: [
          "You're comfortable linking every account and want a free tool",
          "Investment fee analysis matters more to you than budgeting",
          "You may want a paid human adviser later",
        ],
      },
      {
        heading: "Choose Emerald If",
        bullets: [
          "You'd rather upload statements than hand over bank logins",
          "You want budgeting, subscriptions and savings goals next to your portfolio",
          "You don't want a product whose business is selling advisory services",
        ],
      },
    ],
  },
  {
    path: "/compare/monarch",
    linkLabel: "Emerald vs Monarch",
    competitor: "Monarch Money",
    title: "Emerald vs Monarch Money",
    description: "Emerald vs Monarch Money: price, free plan, bank linking, statement imports and investment tracking compared, checked December 2026.",
    eyebrow: "Comparison",
    heading: "Emerald vs Monarch Money",
    intro: "Monarch is one of the most popular Mint replacements and a polished budgeting app. Emerald covers the same everyday ground with a permanent free plan, a lower paid price, and the option to import statements instead of linking your bank.",
    comparison: [
      { label: "Price", emerald: EMERALD_PRICE, other: "$14.99/month or $99.99/year for Core, with a higher annual-only Plus tier" },
      { label: "Free plan", emerald: "Yes. Basic is free with no card required", other: "No. A 7-day trial with a card on file" },
      { label: "Linking accounts", emerald: "Optional. Upload statement files instead, or link through Plaid on Plus and Pro", other: "Built around linked accounts, with manual accounts available" },
      { label: "Investment tracking", emerald: "Holdings, allocation, performance, gains and dividend income by month", other: "Investment accounts, holdings and performance" },
      { label: "Budgeting", emerald: "Monthly budget, categories you can correct, subscriptions and savings goals", other: "Detailed budgets, categories, rules and goals" },
      { label: "Planning", emerald: "FIRE planning with your own assumptions, saved to your account", other: "Goals and forecasting" },
    ],
    sections: [
      {
        heading: "Choose Monarch If",
        bullets: [
          "You want a mature budgeting app and are happy to link every account",
          "You budget with a partner and want a long-established product",
        ],
      },
      {
        heading: "Choose Emerald If",
        bullets: [
          "You want to start free and only pay if it earns its place",
          "You'd rather import statements than share bank logins",
          "Your investments and dividends matter as much as your budget",
        ],
      },
    ],
  },
  {
    path: "/compare/ynab",
    linkLabel: "Emerald vs YNAB",
    competitor: "YNAB",
    title: "Emerald vs YNAB (You Need A Budget)",
    description: "Emerald vs YNAB: price, free plan, budgeting style and investment tracking compared, checked December 2026.",
    eyebrow: "Comparison",
    heading: "Emerald vs YNAB",
    intro: "YNAB (You Need A Budget) is built around one method: give every dollar a job before you spend it. Emerald is broader and lighter: spending, budgets, subscriptions and savings next to your investments and net worth, with a free plan.",
    comparison: [
      { label: "Price", emerald: EMERALD_PRICE, other: "$14.99/month or $109/year" },
      { label: "Free plan", emerald: "Yes. Basic is free with no card required", other: "No. A 34-day free trial" },
      { label: "Budgeting style", emerald: "A monthly budget that fits your pay, with spending tracked automatically", other: "Zero-based budgeting: assign every dollar before you spend it" },
      { label: "Investments", emerald: "Holdings, allocation, performance, gains and dividend income", other: "Tracks account balances; not built for holdings or performance" },
      { label: "Linking accounts", emerald: "Optional. Upload statement files instead, or link through Plaid on Plus and Pro", other: "Linked or manual accounts" },
    ],
    sections: [
      {
        heading: "Choose YNAB If",
        bullets: [
          "You want a strict, hands-on budgeting method and the habit it builds",
          "Investments aren't part of what you need to track",
        ],
      },
      {
        heading: "Choose Emerald If",
        bullets: [
          "You want to see spending and investments in one place",
          "You want a budget without assigning every dollar by hand",
          "YNAB's price increases pushed you to look elsewhere",
        ],
      },
    ],
  },
  {
    path: "/dividend-tracker",
    linkLabel: "Dividend Tracker",
    title: "Dividend Tracker For Your Whole Portfolio",
    description: "Track dividend income by month across your brokerage accounts. Import statements from Fidelity, Schwab, Vanguard and more. Free to start.",
    eyebrow: "Dividend Tracking",
    heading: "Track Your Dividend Income In One Place",
    intro: "When dividends are spread across several brokerages, it's hard to see what your portfolio actually pays you. Emerald brings them together and shows your dividend income month by month, next to your holdings and performance.",
    sections: [
      {
        heading: "What You Can See",
        bullets: [
          "Dividend, interest and fund-distribution income by month, across every account you add",
          "Your trailing 12-month and year-to-date income totals",
          "Holdings, allocation, performance and gains in the same workspace",
          "Exports to CSV, PDF or Excel when you want the numbers elsewhere",
        ],
      },
      {
        heading: "Getting Your Data In",
        paragraphs: [
          `Upload CSV exports from Fidelity, Schwab, Vanguard, E*TRADE and other brokerages with no login shared, or on Plus and Pro link eligible accounts through Plaid so balances and activity stay up to date.`,
        ],
      },
      {
        heading: "Who It's For",
        paragraphs: [
          "Dividend investors who hold across more than one brokerage and want one honest total, without a spreadsheet to maintain by hand.",
        ],
      },
    ],
  },
  {
    path: "/fire-calculator",
    linkLabel: "FIRE Calculator",
    title: "FIRE Calculator That Uses Your Real Numbers",
    description: "Estimate your FIRE number and when you could reach financial independence, using your actual invested assets. Assumptions are saved to your account.",
    eyebrow: "FIRE Planning",
    heading: "A FIRE Calculator Connected To Your Real Portfolio",
    intro: "Most FIRE calculators forget everything when you close the tab, and you have to type your balances in by hand. Emerald's FIRE planner starts from the invested assets already in your workspace and keeps your assumptions saved.",
    sections: [
      {
        heading: "How It Works",
        paragraphs: [
          "Your FIRE target is your annual retirement spending, minus other reliable income, divided by your withdrawal rate. At a 4% withdrawal rate, $50,000 a year of spending needs $1,250,000 invested.",
          "Emerald then projects when your portfolio reaches that target, from your current assets and monthly investments, in today's dollars.",
        ],
      },
      {
        heading: "What You Can Adjust",
        bullets: [
          "Current age, invested assets and monthly investments",
          "Annual retirement spending and other retirement income",
          "Expected return, inflation and withdrawal rate",
          "How many years to look ahead",
        ],
      },
      {
        heading: "Its Limits",
        paragraphs: [
          "The projection assumes steady returns and doesn't model market swings, changing expenses or taxes separately. It is an estimate for planning and education, not a guarantee or personal advice.",
        ],
      },
    ],
  },
  {
    path: "/net-worth-tracker",
    linkLabel: "Net Worth Tracker",
    title: "Net Worth Tracker For Investments, Checking And Savings",
    description: "See your total balance across brokerage, checking and savings accounts, and how it changes over time. Works with or without linking your bank. Free to start.",
    eyebrow: "Net Worth Tracking",
    heading: "See Your Whole Financial Picture",
    intro: "Your money lives in a brokerage, a checking account, a savings account and maybe a retirement account, each with its own app. Emerald puts them on one screen so you can see your total and how it moves over time.",
    sections: [
      {
        heading: "What You Get",
        bullets: [
          "Total balance across investments, checking and savings",
          "Performance and gains over time",
          "Allocation across your accounts and holdings",
          "Savings interest earned and your estimated APY",
        ],
      },
      {
        heading: "Your Choice Of How To Connect",
        paragraphs: [
          `Import statement files from ${IMPORT_BANKS} without sharing a login, or link eligible accounts through Plaid on Plus and Pro.`,
        ],
      },
      {
        heading: "Private By Design",
        paragraphs: [
          "Sign-in always requires multi-factor verification, data is encrypted, and your records are visible only to your account. Emerald doesn't sell your financial data.",
        ],
      },
    ],
  },
  {
    path: "/budget-app-without-bank-login",
    linkLabel: "Budget Without Linking Your Bank",
    title: "Budget App That Doesn't Need Your Bank Login",
    description: "Budget and track spending without linking your bank. Upload CSV, OFX or QFX statement files from your bank instead. Free to start.",
    eyebrow: "No Bank Login Needed",
    heading: "Budget Without Handing Over Your Bank Login",
    intro: "Most budgeting apps want you to connect your bank before you can do anything. Emerald works from the statement files your bank already lets you download, so you can budget and track spending without linking anything.",
    sections: [
      {
        heading: "How It Works",
        bullets: [
          "Download a CSV, OFX or QFX export from your bank's website",
          `Upload it to Emerald. Exports from ${IMPORT_BANKS} are supported`,
          "Emerald sorts transactions into categories you can correct",
          "Set a monthly budget and see income, spending and transfers by month",
        ],
      },
      {
        heading: "Why People Choose It",
        paragraphs: [
          "You never share a bank password or connection with a third party. If you later want balances to update on their own, Plus and Pro can link eligible accounts through Plaid. It stays optional.",
        ],
      },
      {
        heading: "The Trade-Off",
        paragraphs: [
          "Imported data is only as fresh as your last upload, so you'll want to add a new statement each month. The free Basic plan includes five imports a month.",
        ],
      },
    ],
  },
];

export function seoPageFor(path: string): SeoPage | undefined {
  return seoPages.find((page) => page.path === path);
}
