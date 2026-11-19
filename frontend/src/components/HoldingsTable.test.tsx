import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HoldingsTable } from "./HoldingsTable";
import type { Holding } from "../types/portfolio";

const mockHoldings: Holding[] = [
  {
    id: "h1",
    account_id: "acc1",
    account_name: "Individual",
    symbol: "AAPL",
    security_name: "Apple Inc.",
    security_type: "common_stock",
    quantity: 10,
    price: { amount: 150, currency: "USD" },
    market_value: { amount: 1500, currency: "USD" },
    cost_basis: { amount: 1200, currency: "USD" },
    unrealized_gain_loss: { amount: 300, currency: "USD" },
    unrealized_gain_loss_percent: 25,
    daily_gain_loss: { amount: 15, currency: "USD" },
    daily_gain_loss_percent: 1.01,
    as_of: "2026-10-30"
  },
  {
    id: "h2",
    account_id: "acc2",
    account_name: "Roth IRA",
    symbol: "VOO",
    security_name: "Vanguard S&P 500 ETF",
    security_type: "etf",
    quantity: 5,
    price: { amount: 400, currency: "USD" },
    market_value: { amount: 2000, currency: "USD" },
    cost_basis: { amount: 1800, currency: "USD" },
    unrealized_gain_loss: { amount: 200, currency: "USD" },
    unrealized_gain_loss_percent: 11.11,
    daily_gain_loss: { amount: -20, currency: "USD" },
    daily_gain_loss_percent: -0.99,
    as_of: "2026-10-30"
  },
  {
    id: "h3",
    account_id: "acc1",
    account_name: "Individual",
    symbol: "SPAXX",
    security_name: "Fidelity Government Money Market",
    security_type: "money_market",
    quantity: 500,
    price: { amount: 1, currency: "USD" },
    market_value: { amount: 500, currency: "USD" },
    cost_basis: { amount: 500, currency: "USD" },
    unrealized_gain_loss: { amount: 0, currency: "USD" },
    unrealized_gain_loss_percent: 0,
    daily_gain_loss: { amount: 0, currency: "USD" },
    daily_gain_loss_percent: 0,
    as_of: "2026-10-30"
  }
];

describe("HoldingsTable", () => {
  it("renders all holdings and summary totals by default", () => {
    const html = renderToStaticMarkup(<HoldingsTable holdings={mockHoldings} />);
    expect(html).toContain("AAPL");
    expect(html).toContain("Apple Inc.");
    expect(html).toContain("VOO");
    expect(html).toContain("Vanguard S&amp;P 500 ETF");
    expect(html).toContain("SPAXX");
    expect(html).toContain("3 positions");
    // "Total" sits in the Symbol column; the count is in its own cells beside it.
    expect(html).toContain(">Total<");
  });

  it("renders the empty state when no holdings are provided", () => {
    const html = renderToStaticMarkup(<HoldingsTable holdings={[]} />);
    expect(html).toContain("No holdings found");
    expect(html).toContain("Holdings will automatically appear here");
  });

  it("renders sortable headers with proper accessibility attributes", () => {
    const html = renderToStaticMarkup(<HoldingsTable holdings={mockHoldings} />);
    expect(html).toContain("aria-sort=\"descending\"");
    expect(html).toContain("Symbol");
    expect(html).toContain("Value");
    expect(html).toContain("Total Gain");
  });

  it("supports an account-specific table title", () => {
    const html = renderToStaticMarkup(<HoldingsTable holdings={mockHoldings} title="Individual" />);
    expect(html).toContain(">Individual</h2>");
  });
});
