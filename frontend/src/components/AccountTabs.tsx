import type { Account } from "../types/portfolio";
import { formatAccountLabel, investmentAccounts, sortAccounts } from "../lib/accounts";

type AccountTabsProps = {
  accounts: Account[];
  selectedAccountId: string | null;
  overviewSelected?: boolean;
  onChange: (accountId: string | null) => void;
};

export function AccountTabs({ accounts, selectedAccountId, overviewSelected = false, onChange }: AccountTabsProps) {
  const investments = investmentAccounts(accounts);
  const sortedAccounts = sortAccounts(accounts);
  const showAllInvestments = investments.length > 1;

  return (
    <nav className="account-tabs-sidebar" aria-label="Accounts">
      {showAllInvestments ? (
        <AccountTab
          active={selectedAccountId === null && !overviewSelected}
          label="All Investments"
          onClick={() => onChange(null)}
        />
      ) : null}
      {sortedAccounts.map((account) => (
        <AccountTab
          key={account.id}
          active={selectedAccountId === account.id}
          label={formatAccountLabel(account)}
          onClick={() => onChange(account.id)}
        />
      ))}
    </nav>
  );
}

type AccountTabProps = {
  active: boolean;
  label: string;
  onClick: () => void;
};

function AccountTab({ active, label, onClick }: AccountTabProps) {
  return (
    <button
      className={`account-tab h-10 px-4 text-left text-sm font-semibold transition ${
        active ? "ui-active" : "border border-ink-200 bg-panel text-ink-900 hover:border-primary-400 hover:bg-primary-50 hover:text-primary-500"
      }`}
      
      onClick={onClick}
    >
      {label}
    </button>
  );
}
