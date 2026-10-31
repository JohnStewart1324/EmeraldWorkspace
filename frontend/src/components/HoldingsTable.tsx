import type { Holding } from "../types/portfolio";
import { formatMoney, formatPercent, formatQuantity, signedToneClass } from "../lib/format";

type HoldingsTableProps = {
  holdings: Holding[];
  onSelectHolding?: (holding: Holding) => void;
};

function isClickableHolding(holding: Holding) {
  const symbol = holding.symbol.replace(/\*+$/, "").toUpperCase();
  return !["SPAXX", "FDRXX", "FCASH", "CORE", "CASH"].includes(symbol);
}

function gainTone(amount: number) {
  return `tabular-nums font-semibold ${signedToneClass(amount)}`;
}

export function HoldingsTable({ holdings, onSelectHolding }: HoldingsTableProps) {
  return (
    <section className="surface overflow-hidden">
      <div className="flex items-center justify-between border-b border-ink-200 px-5 py-4">
        <div>
          <h2 className="text-base font-semibold text-ink-900">Holdings</h2>
          <p className="text-sm text-ink-800">
            Positions across linked brokerage accounts. Click a symbol for market data.
          </p>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full table-fixed text-left text-sm">
          <thead className="bg-ink-50 text-xs uppercase tracking-wide text-ink-800">
            <tr>
              <th className="w-40 px-5 py-3 font-semibold">Symbol</th>
              <th className="w-56 px-5 py-3 font-semibold">Name</th>
              <th className="w-28 px-5 py-3 text-right font-semibold">Qty</th>
              <th className="w-28 px-5 py-3 text-right font-semibold">Price</th>
              <th className="w-32 px-5 py-3 text-right font-semibold">Value</th>
              <th className="w-32 px-5 py-3 text-right font-semibold">Today</th>
              <th className="w-32 px-5 py-3 text-right font-semibold">Total Gain</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {holdings.map((holding) => {
              const clickable = Boolean(onSelectHolding) && isClickableHolding(holding);
              return (
                <tr
                  key={holding.id}
                  className={`bg-panel transition hover:bg-primary-50/60 ${
                    clickable ? "cursor-pointer" : ""
                  }`}
                  onClick={clickable ? () => onSelectHolding?.(holding) : undefined}
                >
                  <td className="px-5 py-4">
                    {clickable ? (
                      <button
                        type="button"
                        className="text-left"
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectHolding?.(holding);
                        }}
                      >
                        <div className="font-semibold text-ink-900 hover:text-primary-400 hover:underline">{holding.symbol}</div>
                      </button>
                    ) : (
                      <div className="font-semibold text-ink-900">{holding.symbol}</div>
                    )}
                    <div className="text-xs text-ink-800">{holding.account_name}</div>
                  </td>
                  <td className="px-5 py-4">
                    <div className="truncate text-ink-900">{holding.security_name}</div>
                    <div className="text-xs capitalize text-ink-800">
                      {holding.security_type.replace("_", " ")}
                    </div>
                  </td>
                  <td className="px-5 py-4 text-right tabular-nums text-ink-900">
                    {formatQuantity(holding.quantity)}
                  </td>
                  <td className="px-5 py-4 text-right tabular-nums text-ink-900">
                    {formatMoney(holding.price)}
                  </td>
                  <td className="px-5 py-4 text-right tabular-nums font-semibold text-ink-900">
                    {formatMoney(holding.market_value)}
                  </td>
                  <td className="px-5 py-4 text-right">
                    <div className={gainTone(holding.daily_gain_loss.amount)}>
                      {formatMoney(holding.daily_gain_loss)}
                    </div>
                    <div className={`text-xs tabular-nums ${signedToneClass(holding.daily_gain_loss_percent)}`}>
                      {formatPercent(holding.daily_gain_loss_percent)}
                    </div>
                  </td>
                  <td className="px-5 py-4 text-right">
                    <div className={gainTone(holding.unrealized_gain_loss.amount)}>
                      {formatMoney(holding.unrealized_gain_loss)}
                    </div>
                    <div className={`text-xs tabular-nums ${signedToneClass(holding.unrealized_gain_loss_percent)}`}>
                      {formatPercent(holding.unrealized_gain_loss_percent)}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
