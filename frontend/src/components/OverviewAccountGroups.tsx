import type { CSSProperties } from "react";
import type { Account, PortfolioDashboard } from "../types/portfolio";
import { accountSourceLabel, formatAccountLabel, institutionDisplay, isInvestmentAccount } from "../lib/accounts";
import { formatMoney } from "../lib/format";

type OverviewAccountGroupsProps = {
  accounts: Account[];
  dashboards: Map<string, PortfolioDashboard>;
  onSelect: (accountId: string) => void;
};

export function OverviewAccountGroups({ accounts, dashboards, onSelect }: OverviewAccountGroupsProps) {
  const investments = accounts.filter(isInvestmentAccount);
  const checking = accounts.filter((account) => ["checking", "savings", "money_market"].includes(account.account_type));
  const other = accounts.filter((account) => !isInvestmentAccount(account) && !["checking", "savings", "money_market"].includes(account.account_type));

  if (!accounts.length) return null;

  return (
    <section className="surface p-5" aria-labelledby="overview-accounts-title">
      <div className="mb-4">
        <h2 id="overview-accounts-title" className="text-base font-semibold text-ink-900">Linked accounts</h2>
        <p className="text-xs text-ink-500 sm:text-sm">Plaid accounts are grouped first, followed by other imported accounts.</p>
      </div>
      <div className="overview-account-groups">
        <AccountGroup title="Investments" accounts={investments} dashboards={dashboards} onSelect={onSelect} />
        <AccountGroup title="Checking" accounts={checking} dashboards={dashboards} onSelect={onSelect} />
        {other.length ? <AccountGroup title="Other accounts" accounts={other} dashboards={dashboards} onSelect={onSelect} /> : null}
      </div>
    </section>
  );
}

function AccountGroup({
  title,
  accounts,
  dashboards,
  onSelect
}: {
  title: string;
  accounts: Account[];
  dashboards: Map<string, PortfolioDashboard>;
  onSelect: (accountId: string) => void;
}) {
  const ordered = [...accounts].sort((left, right) => {
    const leftPlaid = accountSourceLabel(left.provider) === "Plaid" ? 0 : 1;
    const rightPlaid = accountSourceLabel(right.provider) === "Plaid" ? 0 : 1;
    return leftPlaid - rightPlaid || left.name.localeCompare(right.name);
  });

  return (
    <div className="overview-account-group">
      <h3>{title}</h3>
      {ordered.length ? ordered.map((account) => {
        const institution = institutionDisplay(account);
        const dashboard = dashboards.get(account.id);
        const amount = ["checking", "savings", "money_market"].includes(account.account_type)
          ? account.balance_current?.amount ?? dashboard?.cash_value.amount ?? 0
          : dashboard?.total_market_value.amount ?? account.balance_current?.amount ?? 0;
        const source = accountSourceLabel(account.provider);
        return (
          <button key={account.id} type="button" className="overview-account-row" onClick={() => onSelect(account.id)}>
            <span className="overview-account-brand" style={{ "--institution-color": institution.color } as CSSProperties}>{institution.name}</span>
            <span className="overview-account-name">{formatAccountLabel(account)}</span>
            <span className="overview-account-source">{source}</span>
            <span className="overview-account-value">{formatMoney({ amount, currency: account.currency })}</span>
          </button>
        );
      }) : <p className="overview-account-empty">None linked</p>}
    </div>
  );
}
