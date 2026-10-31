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
};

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
  return !["checking", "savings", "credit", "credit_card", "money_market"].includes(account.account_type);
}

export function investmentAccounts(accounts: Account[]) {
  return accounts.filter(isInvestmentAccount);
}
