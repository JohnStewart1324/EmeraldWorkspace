export type Money = {
  amount: number;
  currency: string;
};

export type Account = {
  id: string;
  name: string;
  account_type: string;
  institution_name: string;
  currency: string;
  provider: string;
  mask: string | null;
  updated_at: string;
  balance_current?: Money;
  credit_limit?: Money | null;
  liability_details?: Record<string, unknown> | null;
};

export type Holding = {
  id: string;
  account_id: string;
  account_name: string;
  symbol: string;
  security_name: string;
  security_type: string;
  quantity: number;
  cost_basis: Money;
  market_value: Money;
  price: Money;
  price_change?: Money;
  price_change_percent?: number;
  percent_of_account?: number;
  unrealized_gain_loss: Money;
  unrealized_gain_loss_percent: number;
  daily_gain_loss: Money;
  daily_gain_loss_percent: number;
  as_of: string;
};

export type AccountDailyGain = {
  account_id: string;
  account_name: string;
  daily_gain_loss: Money;
  daily_gain_loss_percent: number;
};

export type AllocationSlice = {
  label: string;
  value: Money;
  percent: number;
};

export type PerformancePoint = {
  date: string;
  value: Money;
  investments?: Money;
  checking?: Money;
  savings?: Money;
};

export type MonthlyIncome = {
  /** Calendar month as YYYY-MM. */
  month: string;
  amount: Money;
};

export type PortfolioDashboard = {
  total_market_value: Money;
  total_cost_basis: Money;
  total_unrealized_gain_loss: Money;
  total_unrealized_gain_loss_percent: number;
  total_daily_gain_loss: Money;
  total_daily_gain_loss_percent: number;
  cash_value: Money;
  holdings: Holding[];
  allocation: AllocationSlice[];
  performance: PerformancePoint[];
  account_daily_gains: AccountDailyGain[];
  dividend_income?: MonthlyIncome[];
  last_updated_at: string | null;
  data_source: "database" | "import";
  accounts: Account[];
};

export type PortfolioAIAnalysis = {
  headline: string;
  summary: string;
  highlights: string[];
  watchouts: string[];
  next_steps: string[];
  disclaimer: string;
  generated_at: string;
  data_as_of: string | null;
  free_breakdown_used: boolean;
};

export type Transaction = {
  id: string;
  account_id?: string;
  account_name: string;
  symbol: string | null;
  transaction_type: string;
  category: string | null;
  trade_date: string;
  settle_date: string | null;
  quantity: number | null;
  price: Money | null;
  amount: Money;
  fees: Money;
  description: string;
};

export type RecurringPayment = {
  id: string;
  merchant: string;
  description: string;
  category: string | null;
  frequency: "WEEKLY" | "BIWEEKLY" | "SEMI_MONTHLY" | "MONTHLY" | "ANNUALLY" | "UNKNOWN";
  average_amount: Money;
  latest_amount: Money | null;
  first_charged: string;
  last_charged: string;
  next_payment_date: string | null;
  occurrences: number;
  active: boolean;
  status: "MATURE" | "EARLY_DETECTION" | "TOMBSTONED" | "UNKNOWN";
};

export type RecurringPaymentsResponse = {
  source: "plaid" | "transaction_history" | "unavailable";
  payments: RecurringPayment[];
};

export type RecurringPaymentPreference = {
  stream_key: string;
  category: "bill" | "subscription" | "hidden";
};

export type CheckingStatement = {
  id: string;
  account_id: string;
  source_file_name: string;
  period_start: string;
  period_end: string;
  beginning_balance: number;
  ending_balance: number;
  transaction_count: number;
  transaction_net: number;
  balance_change: number;
  net_spending: number;
  reconciled: boolean;
  minimum_payment?: number | null;
};

export type LinkTokenResponse = {
  link_token: string;
  expiration: string | null;
};

export type SyncSummary = {
  accounts: number;
  securities: number;
  holdings: number;
  transactions: number;
  warning?: string | null;
  refresh_requested: boolean;
  job_id?: string | null;
  status?: "queued" | "running" | "completed" | "failed";
  consent_required_connections: Array<{
    connection_id: string;
    institution_name: string;
    account_masks: string[];
  }>;
};
