import type { Account } from "../types/portfolio";

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  checking: "Checking",
  brokerage: "Brokerage",
  roth_ira: "Roth IRA",
  ira: "IRA",
  "401k": "401(k)",
  hsa: "HSA"
};

export function formatAccountLabel(account: Account) {
  const typeLabel = ACCOUNT_TYPE_LABELS[account.account_type] ?? account.account_type;
  const mask = account.mask ? ` ...${account.mask}` : "";
  if (account.name.toLowerCase().includes(typeLabel.toLowerCase())) {
    return `${account.name}${mask}`;
  }
  return `${typeLabel}${mask}`;
}

export function sortAccounts(accounts: Account[]) {
  const order = ["checking", "brokerage", "roth_ira", "ira", "401k", "hsa"];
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
  return account.account_type !== "checking";
}

export function investmentAccounts(accounts: Account[]) {
  return accounts.filter(isInvestmentAccount);
}
