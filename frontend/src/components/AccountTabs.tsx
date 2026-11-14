import type { CSSProperties } from "react";
import type { Account } from "../types/portfolio";
import { accountSourceLabel, formatAccountName, institutionDisplay, sortAccounts } from "../lib/accounts";

type AccountTabsProps = {
  accounts: Account[];
  selectedAccountId: string | null;
  onChange: (accountId: string | null) => void;
};

export function AccountTabs({ accounts, selectedAccountId, onChange }: AccountTabsProps) {
  const sortedAccounts = sortAccounts(accounts);

  return (
    <nav className="account-tabs-sidebar" aria-label="Accounts">
      {sortedAccounts.map((account) => (
        <AccountTab
          key={account.id}
          active={selectedAccountId === account.id}
          account={account}
          onClick={() => onChange(account.id)}
        />
      ))}
    </nav>
  );
}

type AccountTabProps = {
  active: boolean;
  account: Account;
  onClick: () => void;
};

function AccountTab({ active, account, onClick }: AccountTabProps) {
  const institution = institutionDisplay(account);
  const accountName = formatAccountName(account);
  const mask = account.mask?.trim() ? `...${account.mask.trim()}` : "";
  const source = accountSourceLabel(account.provider);
  return (
    <button
      className={`account-tab h-10 px-4 text-left text-sm font-semibold transition ${
        active ? "ui-active" : "border border-ink-200 bg-panel text-ink-900 hover:border-primary-400 hover:bg-primary-50 hover:text-primary-500"
      }`}
      aria-label={`${institution.name} ${accountName}${mask ? ` ${mask}` : ""}`}
      onClick={onClick}
    >
      <span className="account-tab-company" style={{ "--institution-color": institution.color } as CSSProperties}>{institution.name}</span>
      <span className="account-tab-name">{accountName}</span>
      {mask ? <span className="account-tab-mask">{mask}</span> : null}
      <span className={`account-tab-source account-tab-source-${source === "Plaid" ? "plaid" : "manual"}`}>{source}</span>
    </button>
  );
}
