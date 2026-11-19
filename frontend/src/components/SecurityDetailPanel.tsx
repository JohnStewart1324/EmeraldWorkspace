import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import type { Holding } from "../types/portfolio";
import type { MarketRange, SecurityMarketData } from "../types/market";
import { marketRangeOptions } from "../types/market";
import { fetchSecurityMarketData, getErrorMessage } from "../lib/api";
import { formatMoney, formatPercent, signedToneClass } from "../lib/format";
import { chartMoneyAxisFormatter, chartValueDomain } from "../lib/chartDomain";
import { chartTheme } from "../lib/theme";
import { chartAxisProps, useCompactLayout } from "../lib/useCompactLayout";

type SecurityDetailPanelProps = {
  holding: Holding | null;
  onClose: () => void;
};

function formatSignedMoney(amount: number, currency: string) {
  const prefix = amount > 0 ? "+" : amount < 0 ? "-" : "";
  return `${prefix}${formatMoney(Math.abs(amount), currency)}`;
}

export function SecurityDetailPanel({ holding, onClose }: SecurityDetailPanelProps) {
  const [range, setRange] = useState<MarketRange>("6mo");
  const axis = chartAxisProps(useCompactLayout());
  const [marketData, setMarketData] = useState<SecurityMarketData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!holding) {
      setMarketData(null);
      setError(null);
      return;
    }

    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await fetchSecurityMarketData(holding.symbol, range);
        if (!cancelled) {
          setMarketData(data);
        }
      } catch (loadError) {
        if (!cancelled) {
          setMarketData(null);
          setError(getErrorMessage(loadError));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [holding, range]);

  const chartData = useMemo(
    () =>
      (marketData?.history ?? []).map((point) => ({
        date: point.date.slice(5),
        fullDate: point.date,
        close: point.close
      })),
    [marketData]
  );
  const priceDomain = chartValueDomain(chartData.map((point) => point.close));

  if (!holding) {
    return null;
  }

  const isPositive = (marketData?.change ?? 0) >= 0;
  const changeTone = signedToneClass(marketData?.change_percent ?? marketData?.change ?? 0);
  const strokeColor = isPositive ? chartTheme.gainStroke : chartTheme.lossStroke;
  const fillId = isPositive ? "securityGainFill" : "securityLossFill";

  return (
    <div className="app-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="surface flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden" role="dialog">
        <div className="flex items-start justify-between gap-4 border-b border-ink-200 px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Security</p>
            <h2 className="truncate text-xl font-semibold text-ink-900">{holding.symbol}</h2>
            <p className="truncate text-sm text-ink-500">
              {marketData?.name ?? holding.security_name}
            </p>
          </div>
          <button className="icon-button shrink-0" onClick={onClose} title="Close">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto px-5 py-5">
          <div className="grid grid-cols-3 gap-4">
            <div className="border border-ink-200 bg-panel p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Current Price</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-ink-900">
                {marketData ? formatMoney(marketData.current_price, marketData.currency) : "—"}
              </p>
            </div>
            <div className="border border-ink-200 bg-panel p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Today</p>
              <p className={`mt-2 text-2xl font-semibold tabular-nums ${changeTone}`}>
                {marketData ? formatSignedMoney(marketData.change, marketData.currency) : "—"}
              </p>
              <p className={`text-sm tabular-nums ${changeTone}`}>
                {marketData ? formatPercent(marketData.change_percent) : ""}
              </p>
            </div>
            <div className="border border-ink-200 bg-panel p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Your Position</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-ink-900">
                {formatMoney(holding.market_value)}
              </p>
              <p className="text-sm text-ink-500">{holding.account_name}</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {marketRangeOptions.map((option) => {
              const active = option.id === range;
              return (
                <button
                  key={option.id}
                  className={`h-9 px-3 text-sm font-semibold transition ${
                    active ? "ui-active" : "border border-ink-200 bg-panel text-ink-600 hover:bg-primary-50 hover:text-primary-500"
                  }`}
                  
                  onClick={() => setRange(option.id)}
                  disabled={loading}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          {loading ? (
            <div
              className="flex h-80 items-center justify-center border border-dashed border-ink-200 bg-ink-50 text-sm text-ink-500"
              
            >
              Loading market data from Yahoo Finance...
            </div>
          ) : null}

          {!loading && error ? (
            <div className="border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300" >
              {error}
            </div>
          ) : null}

          {!loading && !error && chartData.length ? (
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                  <defs>
                    <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={strokeColor} stopOpacity={0.28} />
                      <stop offset="95%" stopColor={strokeColor} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={chartTheme.grid} vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickLine={false}
                    axisLine={false}
                    minTickGap={axis.xTickGap}
                    tick={{ fill: chartTheme.axis, fontSize: axis.fontSize }}
                  />
                  <YAxis
                    width={axis.yWidth}
                    tickLine={false}
                    axisLine={false}
                    tick={{ fill: chartTheme.axis, fontSize: axis.fontSize }}
                    domain={priceDomain}
                    tickFormatter={chartMoneyAxisFormatter(priceDomain)}
                  />
                  <Tooltip
                    labelFormatter={(_, payload) => {
                      const fullDate = payload?.[0]?.payload?.fullDate;
                      return fullDate ? String(fullDate) : "";
                    }}
                    formatter={(value) => [formatMoney(Number(value)), "Close"]}
                    contentStyle={{
                      borderRadius: 2,
                      border: `1px solid ${chartTheme.tooltipBorder}`,
                      backgroundColor: chartTheme.tooltipBg,
                      color: chartTheme.text,
                      boxShadow: chartTheme.tooltipShadow
                    }}
                  />
                  <Area
                    type="linear"
                    dataKey="close"
                    stroke={strokeColor}
                    strokeWidth={2}
                    fill={`url(#${fillId})`}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
