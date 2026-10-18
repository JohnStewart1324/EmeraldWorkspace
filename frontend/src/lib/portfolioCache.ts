import type { Account, PortfolioDashboard, Transaction } from "../types/portfolio";

export const ALL_INVESTMENTS_KEY = "all";

export function dashboardCacheKey(accountId: string | null) {
  return accountId ?? ALL_INVESTMENTS_KEY;
}

export type PortfolioCache = {
  dashboards: Map<string, PortfolioDashboard>;
  transactions: Map<string, Transaction[]>;
  accounts: Account[];
};

export function createPortfolioCache(
  batch: {
    accounts: Account[];
    dashboards: Record<string, PortfolioDashboard>;
  },
  transactionsByKey: Record<string, Transaction[]>
): PortfolioCache {
  return {
    accounts: batch.accounts,
    dashboards: new Map(Object.entries(batch.dashboards)),
    transactions: new Map(Object.entries(transactionsByKey))
  };
}

export function filterInvestmentTransactions(transactions: Transaction[], accounts: Account[]) {
  const investmentNames = new Set(
    accounts.filter((account) => account.account_type !== "checking").map((account) => account.name)
  );
  return transactions.filter((transaction) => investmentNames.has(transaction.account_name));
}
