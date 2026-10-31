import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { DataFreshnessBanner } from "./DataFreshnessBanner";
import type { PortfolioDashboard } from "../types/portfolio";

const dashboard = (last_updated_at: string | null): PortfolioDashboard => ({
  total_market_value: { amount: 0, currency: "USD" },
  total_cost_basis: { amount: 0, currency: "USD" },
  total_unrealized_gain_loss: { amount: 0, currency: "USD" },
  total_unrealized_gain_loss_percent: 0,
  total_daily_gain_loss: { amount: 0, currency: "USD" },
  total_daily_gain_loss_percent: 0,
  cash_value: { amount: 0, currency: "USD" },
  holdings: [], allocation: [], performance: [], account_daily_gains: [],
  last_updated_at, data_source: "import", accounts: []
});

afterEach(() => vi.useRealTimers());

it("labels a recent snapshot as current", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-22T12:00:00Z"));
  const html = renderToStaticMarkup(<DataFreshnessBanner dashboard={dashboard("2026-10-22T09:00:00Z")} />);
  expect(html).toContain("Data is current");
  expect(html).toContain("Imported data");
});

it("warns when no snapshot exists", () => {
  const html = renderToStaticMarkup(<DataFreshnessBanner dashboard={dashboard(null)} />);
  expect(html).toContain("No snapshot yet");
  expect(html).toContain("Import a statement");
});
