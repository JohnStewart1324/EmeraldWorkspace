import type { PortfolioDashboard } from "../types/portfolio";

export const emptyDashboard: PortfolioDashboard = {
  total_market_value: { amount: 0, currency: "USD" },
  total_cost_basis: { amount: 0, currency: "USD" },
  total_unrealized_gain_loss: { amount: 0, currency: "USD" },
  total_unrealized_gain_loss_percent: 0,
  total_daily_gain_loss: { amount: 0, currency: "USD" },
  total_daily_gain_loss_percent: 0,
  cash_value: { amount: 0, currency: "USD" },
  holdings: [],
  allocation: [],
  performance: [],
  account_daily_gains: [],
  last_updated_at: null,
  data_source: "database",
  accounts: []
};
