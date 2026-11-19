import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Filter, Search, X } from "lucide-react";
import type { Holding } from "../types/portfolio";
import { formatMoney, formatPercent, formatQuantity, signedToneClass } from "../lib/format";

type HoldingsTableProps = {
  holdings: Holding[];
  onSelectHolding?: (holding: Holding) => void;
  title?: string;
};

type SortKey =
  | "symbol"
  | "security_name"
  | "quantity"
  | "price"
  | "price_change"
  | "market_value"
  | "daily_gain_loss"
  | "unrealized_gain_loss";

type SortDirection = "asc" | "desc";
type FilterType = "all" | "stock" | "etf" | "mutual_fund" | "cash";

function isCashEquivalent(symbol: string) {
  const clean = symbol.replace(/\*+$/, "").toUpperCase();
  return ["SPAXX", "FDRXX", "FCASH", "CORE", "CASH", "VMFXX", "SPRXX", "VMMXX", "FZDXX"].includes(clean);
}

function isClickableHolding(holding: Holding) {
  if (isCashEquivalent(holding.symbol)) return false;
  return !["cash", "money_market"].includes(holding.security_type.toLowerCase().replace(/-/g, "_"));
}

function gainTone(amount: number) {
  return `tabular-nums font-semibold ${signedToneClass(amount)}`;
}

const FILTER_OPTIONS: { id: FilterType; label: string }[] = [
  { id: "all", label: "All" },
  { id: "stock", label: "Stocks" },
  { id: "etf", label: "ETFs" },
  { id: "mutual_fund", label: "Funds" },
  { id: "cash", label: "Cash & Reserves" }
];

export function HoldingsTable({ holdings, onSelectHolding, title = "Holdings" }: HoldingsTableProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<FilterType>("all");
  const [sortKey, setSortKey] = useState<SortKey>("market_value");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDirection(key === "symbol" || key === "security_name" ? "asc" : "desc");
    }
  }

  const filteredHoldings = useMemo(() => {
    return holdings.filter((holding) => {
      // Type filtering
      if (typeFilter === "stock") {
        const isStock =
          (holding.security_type === "common_stock" || holding.security_type === "stock") &&
          !isCashEquivalent(holding.symbol);
        if (!isStock) return false;
      } else if (typeFilter === "etf") {
        if (holding.security_type.toLowerCase() !== "etf") return false;
      } else if (typeFilter === "mutual_fund") {
        if (holding.security_type.toLowerCase() !== "mutual_fund" || isCashEquivalent(holding.symbol)) return false;
      } else if (typeFilter === "cash") {
        const isCash =
          ["cash", "money_market"].includes(holding.security_type.toLowerCase().replace(/-/g, "_")) || isCashEquivalent(holding.symbol);
        if (!isCash) return false;
      }

      // Search query filtering
      if (searchQuery.trim()) {
        const query = searchQuery.trim().toLowerCase();
        const matchesSymbol = holding.symbol.toLowerCase().includes(query);
        const matchesName = holding.security_name.toLowerCase().includes(query);
        const matchesAccount = holding.account_name.toLowerCase().includes(query);
        if (!matchesSymbol && !matchesName && !matchesAccount) {
          return false;
        }
      }

      return true;
    });
  }, [holdings, searchQuery, typeFilter]);

  const sortedHoldings = useMemo(() => {
    return [...filteredHoldings].sort((left, right) => {
      let comparison = 0;
      switch (sortKey) {
        case "symbol":
          comparison = left.symbol.localeCompare(right.symbol);
          break;
        case "security_name":
          comparison = left.security_name.localeCompare(right.security_name);
          break;
        case "quantity":
          comparison = left.quantity - right.quantity;
          break;
        case "price":
          comparison = left.price.amount - right.price.amount;
          break;
        case "price_change":
          comparison = (left.price_change?.amount ?? 0) - (right.price_change?.amount ?? 0);
          break;
        case "market_value":
          comparison = left.market_value.amount - right.market_value.amount;
          break;
        case "daily_gain_loss":
          comparison = left.daily_gain_loss.amount - right.daily_gain_loss.amount;
          break;
        case "unrealized_gain_loss":
          comparison = left.unrealized_gain_loss.amount - right.unrealized_gain_loss.amount;
          break;
      }
      return sortDirection === "asc" ? comparison : -comparison;
    });
  }, [filteredHoldings, sortDirection, sortKey]);

  // Aggregate totals for the filtered set
  const filteredTotals = useMemo(() => {
    const totalValue = filteredHoldings.reduce((sum, h) => sum + h.market_value.amount, 0);
    const totalPercentOfAccount = filteredHoldings.reduce(
      (sum, h) => sum + (h.percent_of_account ?? 0),
      0
    );
    const totalDailyGain = filteredHoldings.reduce((sum, h) => sum + h.daily_gain_loss.amount, 0);
    const totalUnrealizedGain = filteredHoldings.reduce(
      (sum, h) => sum + h.unrealized_gain_loss.amount,
      0
    );
    const totalCostBasis = totalValue - totalUnrealizedGain;
    const dailyGainPercent =
      totalValue - totalDailyGain !== 0
        ? (totalDailyGain / (totalValue - totalDailyGain)) * 100
        : 0;
    const unrealizedGainPercent =
      totalCostBasis > 0 ? (totalUnrealizedGain / totalCostBasis) * 100 : 0;

    return {
      totalValue,
      totalPercentOfAccount,
      totalDailyGain,
      dailyGainPercent,
      totalUnrealizedGain,
      unrealizedGainPercent,
      currency: filteredHoldings[0]?.market_value.currency ?? "USD"
    };
  }, [filteredHoldings]);

  function renderSortIcon(columnKey: SortKey) {
    if (sortKey !== columnKey) {
      return <ArrowUpDown size={13} className="opacity-40" aria-hidden="true" />;
    }
    return sortDirection === "asc" ? (
      <ArrowUp size={13} className="text-primary-400" aria-hidden="true" />
    ) : (
      <ArrowDown size={13} className="text-primary-400" aria-hidden="true" />
    );
  }

  const hasActiveFilters = searchQuery.trim() !== "" || typeFilter !== "all";

  return (
    <section className="surface overflow-hidden" aria-labelledby="holdings-section-title">
      <div className="flex flex-col gap-3 border-b border-ink-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 id="holdings-section-title" className="text-base font-semibold text-ink-900">
              {title}
            </h2>
            <span className="rounded bg-primary-50 px-2 py-0.5 text-xs font-semibold text-primary-400">
              {holdings.length} {holdings.length === 1 ? "position" : "positions"}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ink-500 sm:text-sm">
            Positions across linked brokerage accounts. Click a symbol for market history.
          </p>
        </div>

        {holdings.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            {/* Search Input */}
            <div className="relative min-w-[200px] flex-1 sm:w-64 sm:flex-initial">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search symbol, name..."
                className="w-full border border-ink-200 bg-panel py-1.5 pl-8 pr-7 text-xs text-ink-900 placeholder:text-ink-500 focus:border-primary-400 focus:outline-none"
                aria-label="Search holdings"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-500 hover:text-ink-900"
                  aria-label="Clear search"
                >
                  <X size={13} />
                </button>
              ) : null}
            </div>

            {/* Type Filter Buttons */}
            <div className="inline-flex max-w-full flex-wrap items-center gap-1 border border-ink-200 bg-panel p-0.5">
              {FILTER_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setTypeFilter(option.id)}
                  className={`h-7 px-2.5 text-xs font-semibold transition ${
                    typeFilter === option.id
                      ? "ui-active"
                      : "text-ink-900 hover:bg-primary-50 hover:text-primary-500"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            {hasActiveFilters ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setTypeFilter("all");
                }}
                className="flex h-7 items-center gap-1 px-2 text-xs font-medium text-ink-500 hover:text-ink-900"
                title="Clear all filters"
              >
                <X size={12} />
                <span>Reset</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {holdings.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-8 text-center text-ink-500">
          <p className="text-sm font-semibold text-ink-900">No holdings found</p>
          <p className="mt-1 max-w-md text-xs text-ink-500">
            Holdings will automatically appear here once statements or brokerage CSVs are imported.
          </p>
        </div>
      ) : sortedHoldings.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-8 text-center text-ink-500">
          <p className="text-sm font-semibold text-ink-900">No matching holdings</p>
          <p className="mt-1 text-xs text-ink-500">
            No positions match your search {searchQuery ? `"${searchQuery}"` : ""} with the selected filters.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery("");
              setTypeFilter("all");
            }}
            className="command-button mt-3 text-xs"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="holdings-table min-w-full table-fixed text-left text-sm">
            <thead className="bg-ink-50 text-xs uppercase tracking-wide text-ink-500">
              <tr>
                <th className="w-40 px-5 py-3 font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort("symbol")}
                    className="flex items-center gap-1.5 hover:text-ink-900"
                    aria-sort={
                      sortKey === "symbol" ? (sortDirection === "asc" ? "ascending" : "descending") : undefined
                    }
                  >
                    <span>Symbol</span>
                    {renderSortIcon("symbol")}
                  </button>
                </th>
                <th className="w-56 px-5 py-3 font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort("security_name")}
                    className="flex items-center gap-1.5 hover:text-ink-900"
                    aria-sort={
                      sortKey === "security_name"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    <span>Name</span>
                    {renderSortIcon("security_name")}
                  </button>
                </th>
                <th className="w-28 px-5 py-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort("quantity")}
                    className="ml-auto flex items-center gap-1.5 hover:text-ink-900"
                    aria-sort={
                      sortKey === "quantity"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    <span>Qty</span>
                    {renderSortIcon("quantity")}
                  </button>
                </th>
                <th className="w-28 px-5 py-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort("price")}
                    className="ml-auto flex items-center gap-1.5 hover:text-ink-900"
                    aria-sort={
                      sortKey === "price"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    <span>Price</span>
                    {renderSortIcon("price")}
                  </button>
                </th>
                <th className="w-32 px-5 py-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort("daily_gain_loss")}
                    className="ml-auto flex items-center gap-1.5 hover:text-ink-900"
                    aria-sort={
                      sortKey === "daily_gain_loss"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    <span className="flex flex-col items-end leading-tight">
                      <span>Tdy $G/L</span>
                      <span>TDY $G/L%</span>
                    </span>
                    {renderSortIcon("daily_gain_loss")}
                  </button>
                </th>
                <th className="w-32 px-5 py-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort("price_change")}
                    className="ml-auto flex items-center gap-1.5 hover:text-ink-900"
                    aria-sort={
                      sortKey === "price_change"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    <span>Change</span>
                    {renderSortIcon("price_change")}
                  </button>
                </th>
                <th className="w-32 px-5 py-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort("market_value")}
                    className="ml-auto flex items-center gap-1.5 hover:text-ink-900"
                    aria-sort={
                      sortKey === "market_value"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    <span>Value</span>
                    {renderSortIcon("market_value")}
                  </button>
                </th>
                <th className="w-28 px-5 py-3 text-right font-semibold">
                  <span>% of Acct</span>
                </th>
                <th className="w-32 px-5 py-3 text-right font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSort("unrealized_gain_loss")}
                    className="ml-auto flex items-center gap-1.5 hover:text-ink-900"
                    aria-sort={
                      sortKey === "unrealized_gain_loss"
                        ? sortDirection === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    <span>Total Gain</span>
                    {renderSortIcon("unrealized_gain_loss")}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {sortedHoldings.map((holding) => {
                const clickable = Boolean(onSelectHolding) && isClickableHolding(holding);
                return (
                  <tr
                    key={holding.id}
                    className={`bg-panel transition hover:bg-primary-50/60 ${
                      clickable ? "cursor-pointer" : ""
                    }`}
                    onClick={clickable ? () => onSelectHolding?.(holding) : undefined}
                  >
                    <td className="hc-symbol px-5 py-4">
                      {clickable ? (
                        <button
                          type="button"
                          className="text-left"
                          onClick={(event) => {
                            event.stopPropagation();
                            onSelectHolding?.(holding);
                          }}
                        >
                          <div className="font-semibold text-ink-900 hover:text-primary-400 hover:underline">
                            {holding.symbol}
                          </div>
                        </button>
                      ) : (
                        <div className="font-semibold text-ink-900">{holding.symbol}</div>
                      )}
                    </td>
                    <td className="hc-name px-5 py-4">
                      <div className="truncate text-ink-900" title={holding.security_name}>
                        {holding.security_name}
                      </div>
                      <div className="text-xs capitalize text-ink-500">
                        {holding.security_type.replace("_", " ")}
                      </div>
                    </td>
                    <td className="hc-qty px-5 py-4 text-right tabular-nums text-ink-900" data-label="Qty">
                      {formatQuantity(holding.quantity)}
                    </td>
                    <td className="hc-price px-5 py-4 text-right tabular-nums text-ink-900" data-label="Price">
                      {formatMoney(holding.price)}
                    </td>
                    <td className="hc-today px-5 py-4 text-right" data-label="Today">
                      <div className={gainTone(holding.daily_gain_loss.amount)}>
                        {formatMoney(holding.daily_gain_loss)}
                      </div>
                      <div
                        className={`text-xs tabular-nums ${signedToneClass(holding.daily_gain_loss_percent)}`}
                      >
                        {formatPercent(holding.daily_gain_loss_percent)}
                      </div>
                    </td>
                    <td className="hc-change px-5 py-4 text-right" data-label="Change">
                      <div className={gainTone(holding.price_change?.amount ?? 0)}>
                        {formatMoney(
                          holding.price_change ?? {
                            amount: 0,
                            currency: holding.price.currency
                          }
                        )}
                      </div>
                      <div
                        className={`text-xs tabular-nums ${signedToneClass(
                          holding.price_change_percent ?? 0
                        )}`}
                      >
                        {formatPercent(holding.price_change_percent ?? 0)}
                      </div>
                    </td>
                    <td className="hc-value px-5 py-4 text-right tabular-nums font-semibold text-ink-900">
                      {formatMoney(holding.market_value)}
                    </td>
                    <td className="hc-pct px-5 py-4 text-right tabular-nums text-ink-900" data-label="Of account">
                      {formatPercent(holding.percent_of_account ?? 0)}
                    </td>
                    <td className="hc-total px-5 py-4 text-right" data-label="Total gain">
                      <div className={gainTone(holding.unrealized_gain_loss.amount)}>
                        {formatMoney(holding.unrealized_gain_loss)}
                      </div>
                      <div
                        className={`text-xs tabular-nums ${signedToneClass(holding.unrealized_gain_loss_percent)}`}
                      >
                        {formatPercent(holding.unrealized_gain_loss_percent)}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {/* Summary Footer */}
            <tfoot className="border-t border-ink-200 bg-ink-50/70 text-xs font-semibold text-ink-900">
              <tr>
                {/* "Total" sits in the Symbol column (pinned on phones); the count
                    gets its own cells so a wide pinned label never hides the totals. */}
                <td className="hf-label px-5 py-3">
                  <span className="text-ink-900">Total</span>
                </td>
                <td colSpan={3} className="hf-count px-5 py-3">
                  <span className="text-ink-500">
                    {sortedHoldings.length} {sortedHoldings.length === 1 ? "position" : "positions"}
                    {hasActiveFilters ? ` of ${holdings.length}` : ""}
                  </span>
                </td>
                <td className="hf-today px-5 py-3 text-right" data-label="Today">
                  <span className={gainTone(filteredTotals.totalDailyGain)}>
                    {formatMoney({ amount: filteredTotals.totalDailyGain, currency: filteredTotals.currency })}
                  </span>
                  <span className={`ml-1.5 tabular-nums ${signedToneClass(filteredTotals.dailyGainPercent)}`}>
                    ({formatPercent(filteredTotals.dailyGainPercent)})
                  </span>
                </td>
                <td className="hf-change px-5 py-3 text-right">—</td>
                <td className="hf-value px-5 py-3 text-right tabular-nums font-bold text-ink-900">
                  {formatMoney({ amount: filteredTotals.totalValue, currency: filteredTotals.currency })}
                </td>
                <td className="hf-pct px-5 py-3 text-right tabular-nums font-bold text-ink-900">
                  {formatPercent(filteredTotals.totalPercentOfAccount)}
                </td>
                <td className="hf-total px-5 py-3 text-right" data-label="Total gain">
                  <span className={gainTone(filteredTotals.totalUnrealizedGain)}>
                    {formatMoney({
                      amount: filteredTotals.totalUnrealizedGain,
                      currency: filteredTotals.currency
                    })}
                  </span>
                  <span
                    className={`ml-1.5 tabular-nums ${signedToneClass(filteredTotals.unrealizedGainPercent)}`}
                  >
                    ({formatPercent(filteredTotals.unrealizedGainPercent)})
                  </span>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
