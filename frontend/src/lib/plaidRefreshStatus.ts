import type { Account } from "../types/portfolio";
import { accountSourceLabel } from "./accounts";

export type PlaidStatusContext = {
  demo: boolean;
  plan: "basic" | "plus" | "pro";
  accounts: Pick<Account, "id" | "provider">[];
  selectedAccountId: string | null;
};

/**
 * The "Requesting the latest investment values from Plaid…" status only shows
 * for a Plus or Pro user who has a Plaid-linked account and is viewing a
 * Plaid-linked account (never in the demo, never for manual/imported accounts).
 */
export function shouldShowPlaidRefreshStatus({ demo, plan, accounts, selectedAccountId }: PlaidStatusContext): boolean {
  if (demo || plan === "basic" || !selectedAccountId) return false;
  const isPlaid = (account: Pick<Account, "provider">) => accountSourceLabel(account.provider) === "Plaid";
  if (!accounts.some(isPlaid)) return false;
  const selected = accounts.find((account) => account.id === selectedAccountId);
  return Boolean(selected && isPlaid(selected));
}
