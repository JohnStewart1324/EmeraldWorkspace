export type MarketHistoryPoint = {
  date: string;
  close: number;
};

export type SecurityMarketData = {
  symbol: string;
  name: string | null;
  currency: string;
  current_price: number;
  previous_close: number;
  change: number;
  change_percent: number;
  history: MarketHistoryPoint[];
};

export type MarketRange = "1mo" | "3mo" | "6mo" | "1y" | "2y" | "5y" | "max";

export const marketRangeOptions: { id: MarketRange; label: string }[] = [
  { id: "1mo", label: "1M" },
  { id: "3mo", label: "3M" },
  { id: "6mo", label: "6M" },
  { id: "1y", label: "1Y" },
  { id: "2y", label: "2Y" },
  { id: "5y", label: "5Y" }
];
