import type { Transaction } from "../types/portfolio";
import { formatDate, formatMoney, formatQuantity } from "../lib/format";
import { transactionSymbolLabel } from "../lib/transactionSymbol";

type TransactionsTableProps = {
  transactions: Transaction[];
};

export function TransactionsTable({ transactions }: TransactionsTableProps) {
  return (
    <section className="surface overflow-hidden">
      <div className="border-b border-ink-200 px-5 py-4">
        <h2 className="text-base font-semibold text-ink-900">Activity</h2>
        <p className="text-sm text-ink-500">Real imported or synced investment transactions</p>
      </div>
      <div className="overflow-x-auto">
        <table className="transactions-table w-full min-w-[48rem] table-fixed text-left text-sm">
          <thead className="bg-ink-50 text-xs uppercase tracking-wide text-ink-500">
            <tr>
              <th className="w-28 px-3 py-3 font-semibold sm:px-4">Date</th>
              <th className="w-24 px-3 py-3 font-semibold sm:px-4">Type</th>
              <th className="w-24 px-3 py-3 font-semibold sm:px-4">Symbol</th>
              <th className="px-3 py-3 font-semibold sm:px-4">Description</th>
              <th className="w-24 px-3 py-3 text-right font-semibold sm:px-4">Qty</th>
              <th className="w-28 px-3 py-3 text-right font-semibold sm:px-4">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {transactions.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-sm text-ink-500">
                  No synced activity yet.
                </td>
              </tr>
            ) : (
              transactions.map((transaction) => (
                <tr key={transaction.id} className="bg-white transition hover:bg-primary-50/50">
                  <td className="tc-date px-3 py-4 text-ink-700 sm:px-4">
                    {formatDate(transaction.trade_date)}
                    {/* Phones show the type beside the date instead of in its own column. */}
                    <span className="tc-type-inline capitalize"> · {transaction.transaction_type.split("_").join(" ")}</span>
                  </td>
                  <td className="tc-type px-3 py-4 capitalize text-ink-700 sm:px-4">
                    {transaction.transaction_type.split("_").join(" ")}
                  </td>
                  <td className="tc-symbol px-3 py-4 font-semibold text-ink-900 sm:px-4">{transactionSymbolLabel(transaction.symbol, transaction.transaction_type)}</td>
                  <td className="tc-desc max-w-0 px-3 py-4 sm:px-4">
                    <div className="break-words text-ink-700">{transaction.description}</div>
                    <div className="text-xs text-ink-500">{transaction.account_name}</div>
                  </td>
                  <td className="tc-qty px-3 py-4 text-right tabular-nums text-ink-700 sm:px-4" data-label="Qty">
                    {transaction.quantity === null ? "-" : formatQuantity(transaction.quantity)}
                  </td>
                  <td className="tc-amount px-3 py-4 text-right tabular-nums font-semibold text-ink-900 sm:px-4">
                    {formatMoney(transaction.amount)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
