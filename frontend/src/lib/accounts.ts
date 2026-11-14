import type { Account } from "../types/portfolio";

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  checking: "Checking",
  savings: "Savings",
  credit: "Credit",
  credit_card: "Credit card",
  brokerage: "Brokerage",
  roth_ira: "Roth IRA",
  ira: "IRA",
  "401k": "401(k)",
  hsa: "HSA"
  ,mortgage: "Mortgage"
  ,student_loan: "Student loan"
  ,auto_loan: "Auto loan"
  ,consumer_loan: "Consumer loan"
  ,home_equity_loan: "Home equity loan"
  ,line_of_credit: "Line of credit"
  ,home_equity: "Home equity line"
};

const INSTITUTION_BRANDS = [
  { match: ["chase", "jpmorgan", "j.p. morgan"], label: "Chase", color: "#5aa9ff" },
  { match: ["fidelity"], label: "Fidelity", color: "#52d273" },
  { match: ["vanguard"], label: "Vanguard", color: "#e66a78" },
  { match: ["schwab", "charles schwab"], label: "Schwab", color: "#63a9ff" },
  { match: ["bank of america", "bankofamerica"], label: "Bank of America", color: "#ef626c" },
  { match: ["wells fargo", "wellsfargo"], label: "Wells Fargo", color: "#f3b84b" },
  { match: ["robinhood"], label: "Robinhood", color: "#63d6a2" }
] as const;

export function institutionDisplay(account: Account) {
  // The provider identifies how the account was connected, not which company
  // holds it. In particular, `fidelity_access` is the Plaid integration name
  // and must not make every linked institution appear as Fidelity.
  const source = account.institution_name.trim().toLowerCase();
  const brand = INSTITUTION_BRANDS.find(({ match }) => match.some((term) => source.includes(term)));
  if (brand) return { name: brand.label, color: brand.color };
  return { name: account.institution_name.trim() || "Account", color: "#8ed9ad" };
}

export function accountSourceLabel(provider: string) {
  const normalized = provider.toLowerCase();
  return normalized.includes("plaid") || normalized.includes("fidelity_access")
    ? "Plaid"
    : "Manual";
}

export function formatAccountLabel(account: Account) {
  const typeLabel = ACCOUNT_TYPE_LABELS[account.account_type] ?? account.account_type;
  const accountMask = account.mask?.trim() ?? "";
  const mask = accountMask ? ` ...${accountMask}` : "";
  const normalizedName = account.name.trim();
  const nameWithoutMask = accountMask && normalizedName.endsWith(accountMask)
    ? normalizedName.slice(0, -accountMask.length).trim().replace(/[.…]+$/, "").trim()
    : normalizedName;
  if (nameWithoutMask.toLowerCase().includes(typeLabel.toLowerCase())) {
    return `${nameWithoutMask}${mask}`;
  }
  return `${typeLabel}${mask}`;
}

export function formatAccountName(account: Account) {
  const label = formatAccountLabel(account);
  const mask = account.mask?.trim() ? ` ...${account.mask.trim()}` : "";
  const withoutMask = mask && label.endsWith(mask) ? label.slice(0, -mask.length).trim() : label;
  const institution = account.institution_name.trim();
  if (institution && withoutMask.toLowerCase().startsWith(`${institution.toLowerCase()} `)) {
    return withoutMask.slice(institution.length).trim();
  }
  return withoutMask;
}

export function sortAccounts(accounts: Account[]) {
  const order = ["checking", "savings", "credit", "credit_card", "brokerage", "roth_ira", "ira", "401k", "hsa"];
  return [...accounts].sort((left, right) => {
    const leftIndex = order.indexOf(left.account_type);
    const rightIndex = order.indexOf(right.account_type);
    const normalizedLeft = leftIndex === -1 ? order.length : leftIndex;
    const normalizedRight = rightIndex === -1 ? order.length : rightIndex;
    if (normalizedLeft !== normalizedRight) {
      return normalizedLeft - normalizedRight;
    }
    return left.name.localeCompare(right.name);
  });
}

export function isInvestmentAccount(account: Account) {
  const normalizedType = account.account_type.trim().toLowerCase().replace(/[ -]+/g, "_");
  return !["checking", "savings", "credit", "credit_card", "money_market", "mortgage", "student_loan", "auto_loan", "commercial_loan", "consumer_loan", "home_equity_loan", "line_of_credit", "commercial_line_of_credit", "home_equity"].includes(normalizedType);
}

export function investmentAccounts(accounts: Account[]) {
  return accounts.filter(isInvestmentAccount);
}

export function overviewAccounts(accounts: Account[]) {
  const isPlaid = (account: Account) => accountSourceLabel(account.provider) === "Plaid";
  const accountKey = (account: Account) => {
    const mask = account.mask?.trim();
    return mask ? `${account.account_type.toLowerCase()}:${mask}` : null;
  };
  const plaid = accounts.filter(isPlaid);
  const manual = accounts.filter((account) => !isPlaid(account));
  const plaidKeys = new Set<string>();
  const canonicalPlaid = plaid.filter((account) => {
    const key = accountKey(account);
    if (!key) return true;
    if (plaidKeys.has(key)) return false;
    plaidKeys.add(key);
    return true;
  });
  const manualKeys = new Set<string>();
  return [
    ...canonicalPlaid,
    ...manual.filter((account) => {
      const key = accountKey(account);
      if (!key) return true;
      if (plaidKeys.has(key) || manualKeys.has(key)) return false;
      manualKeys.add(key);
      return true;
    })
  ];
}
