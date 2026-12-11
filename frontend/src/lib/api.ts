import axios, { type InternalAxiosRequestConfig } from "axios";
import type { LinkTokenResponse, PortfolioDashboard, SyncSummary, Transaction, CheckingStatement, Account, PortfolioAIAnalysis, RecurringPaymentPreference, RecurringPaymentsResponse } from "../types/portfolio";
import type { ActivityMonthOption } from "../lib/activityPeriods";
import type { SavingsGoal } from "./goals";
import type {
  CsvDirectorySettings,
  CsvImportSummary,
  ImportDataClearSummary,
  ImportInbox
} from "../types/import";
import type { MarketRange, SecurityMarketData } from "../types/market";
import type { BudgetAIContext } from "../components/BudgetingPanel";
import { supportsFolderImports, validateApiTransport } from "./workspaceMode";
import { uploadStatementsSequentially, type UploadProgress } from "./sequentialUploads";
import { isDemoMode } from "./demoMode";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000",
  timeout: 15000
});

// The public demo answers every request in the browser from sample data, so
// it never reaches the portfolio API (loaded only on /demo).
if (isDemoMode()) {
  api.defaults.adapter = (config) => import("./demoApi").then(({ demoAdapter }) => demoAdapter(config));
}

let identityTokenProvider: (() => Promise<string | null>) | null = null;

// The website's authentication provider supplies refreshed ID tokens here.
// Never send a caller-selected user ID to determine record ownership.
export function setIdentityTokenProvider(provider: (() => Promise<string | null>) | null) {
  identityTokenProvider = provider;
}

let identityTokenRefresher: (() => Promise<string | null>) | null = null;
let authExpiredHandler: (() => void) | null = null;

// Forces a new ID token after the API answers 401, so one expired token
// does not leave the signed-in page broken until a full reload.
export function setIdentityTokenRefresher(refresher: (() => Promise<string | null>) | null) {
  identityTokenRefresher = refresher;
}

// Called when the session cannot be renewed, so the app can show sign-in.
export function setAuthExpiredHandler(handler: (() => void) | null) {
  authExpiredHandler = handler;
}

api.interceptors.request.use(async (config) => {
  if (typeof window !== "undefined") validateApiTransport(config.baseURL ?? "", window.location.protocol);
  const token = await identityTokenProvider?.();
  if (token) config.headers.set("Authorization", `Bearer ${token}`);
  return config;
});

type RetriableRequestConfig = InternalAxiosRequestConfig & { _authRetried?: boolean };

api.interceptors.response.use(undefined, async (error: unknown) => {
  if (!axios.isAxiosError(error) || error.response?.status !== 401 || !identityTokenRefresher) {
    throw error;
  }
  const config = error.config as RetriableRequestConfig | undefined;
  if (config && !config._authRetried) {
    config._authRetried = true;
    const token = await identityTokenRefresher();
    if (token) {
      config.headers.set("Authorization", `Bearer ${token}`);
      return api.request(config);
    }
  }
  authExpiredHandler?.();
  throw error;
});

export async function fetchDashboardBatch() {
  try {
    const response = await api.get<{
      data_source: string;
      accounts: Account[];
      dashboards: Record<string, PortfolioDashboard>;
    }>("/api/portfolio/dashboard/batch", {
      params: { _ts: Date.now() },
      timeout: 90000
    });
    return response.data;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) {
      const dashboard = await fetchDashboard(null);
      return {
        data_source: dashboard.data_source,
        accounts: dashboard.accounts,
        dashboards: { all: dashboard }
      };
    }
    throw error;
  }
}

export async function fetchDashboard(accountId?: string | null) {
  const response = await api.get<PortfolioDashboard>("/api/portfolio/dashboard", {
    params: {
      ...(accountId ? { account_id: accountId } : {}),
      _ts: Date.now(),
    },
    timeout: 45000
  });
  return response.data;
}

export async function analyzePortfolio(accountId?: string | null, budget?: BudgetAIContext) {
  const response = await api.post<PortfolioAIAnalysis>("/api/portfolio/analysis", {
    account_id: accountId ?? null,
    budget: budget ?? null
  }, { timeout: 60000 });
  return response.data;
}

export type PortfolioAIChatResponse = {
  reply: string;
  visuals: Array<{
    kind: "summary" | "metric" | "bar" | "warning" | "tip";
    title: string;
    body: string;
    value: string | null;
    percent: number | null;
    items: Array<{ label: string; value: string; percent: number | null }>;
  }>;
  disclaimer: string;
  free_chat_prompts_used: number;
  free_chat_prompts_remaining: number;
  chat_prompts_used_today: number;
  chat_prompts_remaining_today: number | null;
  chat_daily_limit: number | null;
};

export async function chatWithEmeraldAI(accountId: string | null, message: string, budget?: BudgetAIContext) {
  const response = await api.post<PortfolioAIChatResponse>("/api/portfolio/chat", {
    account_id: accountId,
    message,
    budget: budget ?? null
  }, { timeout: 60000 });
  return response.data;
}

export type TransactionFilters = {
  startDate?: string;
  endDate?: string;
  limit?: number;
};

export async function fetchTransactions(accountId?: string | null, filters: TransactionFilters = {}) {
  const params = {
    ...(accountId ? { account_id: accountId } : {}),
    ...(filters.startDate ? { start_date: filters.startDate } : {}),
    ...(filters.endDate ? { end_date: filters.endDate } : {}),
    ...(filters.limit ? { limit: filters.limit } : {})
  };
  const response = await api.get<Transaction[]>("/api/portfolio/transactions", {
    params: Object.keys(params).length ? params : undefined
  });
  return response.data;
}

export async function fetchRecurringPayments(accountId: string) {
  const response = await api.get<RecurringPaymentsResponse>("/api/portfolio/recurring-payments", {
    params: { account_id: accountId },
    timeout: 30000
  });
  return response.data;
}

export async function fetchRecurringPaymentPreferences(accountId: string) {
  const response = await api.get<RecurringPaymentPreference[]>("/api/portfolio/recurring-payment-preferences", {
    params: { account_id: accountId }
  });
  return response.data;
}

export async function saveRecurringPaymentPreference(payload: {
  account_id: string;
  stream_key: string;
  category: RecurringPaymentPreference["category"];
}) {
  const response = await api.put<RecurringPaymentPreference>(
    "/api/portfolio/recurring-payment-preferences", payload
  );
  return response.data;
}

export type TransactionCategoryUpdate = {
  merchant: string;
  category: string;
  updated_transactions: number;
};

export async function updateTransactionCategory(transactionId: string, category: string) {
  const response = await api.post<TransactionCategoryUpdate>(
    `/api/portfolio/transactions/${transactionId}/category`,
    { category }
  );
  return response.data;
}

export async function fetchActivityMonths(accountId?: string | null) {
  const response = await api.get<ActivityMonthOption[]>("/api/portfolio/activity-months", {
    params: accountId ? { account_id: accountId } : undefined
  });
  return response.data;
}

export async function fetchCheckingStatements(accountId?: string | null) {
  const response = await api.get<CheckingStatement[]>("/api/portfolio/checking-statements", {
    params: accountId ? { account_id: accountId } : undefined
  });
  return response.data;
}

export async function deleteAccount(accountId: string) {
  await api.delete(`/api/portfolio/accounts/${encodeURIComponent(accountId)}`);
}

export async function deleteOwnerData() {
  await api.delete("/api/portfolio/data", { timeout: 60000 });
}

export async function createFidelityLinkToken() {
  const response = await api.post<LinkTokenResponse>("/api/integrations/fidelity/link-token", {
    client_user_id: "local-desktop-user"
  });
  return response.data;
}

export async function createFidelityUpdateLinkToken(connectionId: string) {
  const response = await api.post<LinkTokenResponse>("/api/integrations/fidelity/update-link-token", {
    connection_id: connectionId
  }, {
    // Plaid can take longer to mint an update-mode token while an Item is
    // finishing a prior consent update. Do not leave the UI stuck in
    // "Preparing" behind the shorter general API timeout.
    timeout: 60000
  });
  return response.data;
}

export async function exchangeFidelityPublicToken(publicToken: string, institutionName?: string | null) {
  await api.post("/api/integrations/fidelity/exchange-public-token", {
    public_token: publicToken,
    institution_name: institutionName?.trim() || undefined
  });
}

export async function syncFidelity(refresh = false, fullHistory = false) {
  const response = await api.post<SyncSummary>("/api/integrations/fidelity/sync", undefined, {
    params: { refresh, full_history: fullHistory },
    // Plaid investment and transaction refreshes can legitimately take a few
    // minutes, especially while an Item is catching up after consent.
    timeout: 180000
  });
  return response.data;
}

export async function getFidelitySyncStatus(jobId: string) {
  const response = await api.get<SyncSummary>(`/api/integrations/fidelity/sync-status/${jobId}`);
  return response.data;
}

export async function resetFidelityConnection() {
  await api.post("/api/integrations/fidelity/reset");
}

export async function importCsvFiles(
  files: File[],
  onProgress?: (progress: UploadProgress) => void,
  institutionName?: string,
) {
  return uploadStatementsSequentially(files, async (file) => {
    const formData = new FormData();
    formData.append("files", file);
    if (institutionName) formData.append("institution", institutionName);
    const response = await api.post<CsvImportSummary>("/api/import/csv", formData, {
      // Let the browser/Axios supply the multipart boundary for this file.
      timeout: 60000
    });
    return response.data;
  }, onProgress);
}

export async function fetchCsvDirectory() {
  const response = await api.get<CsvDirectorySettings>("/api/import/directory");
  return response.data;
}

export async function fetchImportInbox() {
  const response = await api.get<ImportInbox>("/api/import/inbox");
  return response.data;
}

export async function retryFailedImport(fileId: string) {
  const response = await api.post<CsvImportSummary>(
    `/api/import/inbox/${encodeURIComponent(fileId)}/retry`, null, { timeout: 120000 }
  );
  return response.data;
}

export async function reprocessImport(fileId: string) {
  const response = await api.post<CsvImportSummary>(
    `/api/import/inbox/${encodeURIComponent(fileId)}/reprocess`, null, { timeout: 120000 }
  );
  return response.data;
}

export async function removeImportLibraryItem(fileId: string) {
  await api.delete(`/api/import/inbox/${encodeURIComponent(fileId)}`);
}

export async function saveCsvDirectory(directoryPath: string) {
  const response = await api.put<CsvDirectorySettings>("/api/import/directory", {
    directory_path: directoryPath
  });
  return response.data;
}

export async function importCsvDirectory() {
  const response = await api.post<CsvImportSummary>("/api/import/directory/run", null, {
    timeout: 120000
  });
  return response.data;
}

export async function clearImportedData() {
  const response = await api.delete<ImportDataClearSummary>("/api/import/data", {
    timeout: 60000
  });
  return response.data;
}

export async function requestDataExport() {
  const response = await api.post<{
    download_url: string;
    expires_at: string;
    expires_in_seconds: number;
    source_files_included: number;
  }>("/api/data-export", null, { timeout: 120000 });
  return response.data;
}

export type PrivacyRequestRecord = {
  id: string;
  request_type: "access" | "correction" | "export" | "deletion" | "appeal";
  details: string;
  status: string;
  appeal_of_id: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

export async function fetchPrivacyRequests() {
  const response = await api.get<{ requests: PrivacyRequestRecord[] }>("/api/privacy/requests");
  return response.data.requests;
}

export async function createPrivacyRequest(payload: {
  request_type: PrivacyRequestRecord["request_type"];
  details: string;
  appeal_of_id?: string;
}) {
  const response = await api.post<PrivacyRequestRecord>("/api/privacy/requests", payload);
  return response.data;
}

export async function fetchSecurityMarketData(symbol: string, range: MarketRange = "6mo") {
  const response = await api.get<SecurityMarketData>(`/api/market/securities/${encodeURIComponent(symbol)}`, {
    params: { range },
    timeout: 20000
  });
  return response.data;
}

export async function sendPortfolioReportEmail(payload: {
  subject: string;
  htmlBody: string;
  textBody: string;
}) {
  const response = await api.post<{ delivered_to: string; message_id: string }>(
    "/api/portfolio/report/email",
    {
      subject: payload.subject,
      html_body: payload.htmlBody,
      text_body: payload.textBody
    },
    { timeout: 60000 }
  );
  return response.data;
}

/** Starts Stripe Checkout. ``channel`` records upgrades begun in the Google Play app. */
export async function createBillingCheckout(planId: "plus" | "pro", interval: "month" | "year", channel: "web" | "android_app" = "web") {
  // trial: this checkout starts a free trial (first subscription only).
  const response = await api.post<{ url: string; trial?: boolean }>("/api/billing/checkout", {
    plan_id: planId,
    interval,
    channel
  }, { timeout: 30000 });
  return response.data;
}

export type UsageAllowance = { used: number; limit: number | null };

export type PlanUsage = {
  accounts: UsageAllowance;
  statement_imports: UsageAllowance;
  ai_analyses: UsageAllowance;
  /** Emerald AI prompts: per day on Plus/Pro, in total on Basic. */
  chat_prompts?: UsageAllowance & { period: "day" | "total" };
};

export type BillingSubscription = {
  /** How much of each allowance is used this month (limit null = unlimited). */
  usage?: PlanUsage;
  plan_id: "basic" | "plus" | "pro";
  /** The plan whose features apply now: "basic" when payment is not current. */
  effective_plan_id?: "basic" | "plus" | "pro";
  status: string;
  interval: string | null;
  /** While status is "trialing", the day the trial ends and the card is first charged. */
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  /** True when a Plus or Pro checkout would start with a free trial. Missing on older servers. */
  trial_eligible?: boolean;
  trial_days?: number;
  /** True when Stripe's billing portal (cancel, card, invoices) is available. */
  has_billing_portal?: boolean;
};

export async function fetchBillingSubscription() {
  const response = await api.get<BillingSubscription>("/api/billing/subscription", { timeout: 15000 });
  return response.data;
}

export type AnalyticsSummary = {
  site_id: string;
  period: "7d" | "30d" | "90d";
  /** Visitor counts only include visits from this time on (bots excluded). */
  visitor_count_start?: string;
  user_count: number;
  users: Array<{ username: string | null; email: string | null; sub: string | null; status: string | null; enabled: boolean | null; created_at: string | null; last_modified_at: string | null; last_login_at?: string | null; login_count?: number }>;
  metrics: { visitors: number; unique_ips: number; all_time_visitors: number; logins_today: number; active_users: number; pageviews: number; events: number; signups: number; signins: number; imports: number; exports: number };
  subscriptions: { plus: number; pro: number };
  /** Free trials in progress: not paying yet, so not in revenue. Missing on older servers. */
  trials?: { plus: number; pro: number };
  revenue: { currency: string; monthly_recurring: number; annualized: number; by_plan: { plus: number; pro: number }; basis: string };
  event_counts: Array<{ event: string; count: number }>;
  top_pages: Array<{ page: string; views: number }>;
  daily_pageviews: Array<{ date: string; views: number }>;
  traffic_sources: Array<{ source: string; visitors: number; visits: number; opened_demo?: number; sign_ups_started: number; sign_ups: number }>;
  /** Visitors reaching each sign-up step, by source. Missing on servers older than this field. */
  sign_up_funnel?: Array<{ source: string; started: number; google_started: number; submitted: number; rejected: number; email_confirmed: number; mfa_setup_shown: number; completed: number }>;
  /** Answers to the welcome questions shown after sign-up. */
  onboarding?: { completed: number; skipped: number; questions: Array<{ question: string; answered: number; answers: Array<{ answer: string; count: number }> }> };
};

export async function fetchAnalyticsSummary(period: AnalyticsSummary["period"] = "30d") {
  const response = await api.get<AnalyticsSummary>("/api/admin/analytics/summary", { params: { period } });
  return response.data;
}

export async function recordAnalyticsEvent(payload: { event_name: string; path: string; session_id: string; source?: string }) {
  await api.post("/api/analytics/events", payload, { timeout: 5000 });
}

/** Records that the signed-in person opened the app (admin "last login"). */
export async function recordLogin(source?: string) {
  await api.post("/api/activity/login", null, { timeout: 10000, params: source ? { source } : undefined });
}

export async function createBillingPortal() {
  const response = await api.post<{ url: string }>("/api/billing/portal", null, { timeout: 30000 });
  return response.data;
}

export function getErrorMessage(error: unknown) {
  if (axios.isAxiosError(error)) {
    if (error.response?.status === 413) {
      return "This file exceeds the server’s upload-size limit. Try a smaller export or a shorter statement period. Earlier completed uploads have been kept.";
    }
    const detail = error.response?.data?.detail;
    if (typeof detail === "string") return detail;
    if (error.response?.status === 401) return "Your session has expired. Sign in again to continue.";
    if (error.code === "ECONNABORTED") return "Loading your data took too long. Please retry.";
    if (!error.response) return "We couldn’t connect to the portfolio service. Please check your connection and retry. Your uploaded data has not been cleared.";
    if (error.response.status >= 500) {
      return supportsFolderImports()
        ? "The local portfolio service returned an error. Check the backend and retry."
        : "The portfolio service is temporarily unavailable. Please retry shortly. Your uploaded data has not been cleared.";
    }
    return `Request failed with status ${error.response.status}`;
  }
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

type GoalPayload = {
  id: string;
  name: string;
  target: string;
  target_month: string | null;
  monthly_plan: string | null;
  contributions: Array<{ id: string; date: string; amount: string; note?: string; kind?: "starting" }>;
  created_at: string;
};

export function goalFromPayload(payload: GoalPayload): SavingsGoal {
  return {
    id: payload.id,
    name: payload.name,
    target: Number(payload.target),
    targetMonth: payload.target_month,
    monthlyPlan: payload.monthly_plan === null ? null : Number(payload.monthly_plan),
    contributions: payload.contributions.map((entry) => ({
      id: entry.id,
      date: entry.date,
      amount: Number(entry.amount),
      ...(entry.note ? { note: entry.note } : {}),
      ...(entry.kind ? { kind: entry.kind } : {})
    })),
    createdAt: payload.created_at
  };
}

export function goalToPayload(goal: SavingsGoal): GoalPayload {
  return {
    id: goal.id,
    name: goal.name,
    target: goal.target.toFixed(2),
    target_month: goal.targetMonth,
    monthly_plan: goal.monthlyPlan === null ? null : goal.monthlyPlan.toFixed(2),
    contributions: goal.contributions.map((entry) => ({
      id: entry.id,
      date: entry.date,
      amount: entry.amount.toFixed(2),
      ...(entry.note ? { note: entry.note } : {}),
      ...(entry.kind ? { kind: entry.kind } : {})
    })),
    created_at: goal.createdAt
  };
}

/** Savings goals belong to the signed-in user and sync across their devices. */
export async function fetchGoals() {
  const response = await api.get<GoalPayload[]>("/api/goals");
  return response.data.map(goalFromPayload);
}

export async function saveGoal(goal: SavingsGoal) {
  const response = await api.put<GoalPayload>(`/api/goals/${encodeURIComponent(goal.id)}`, goalToPayload(goal));
  return goalFromPayload(response.data);
}

export async function deleteGoal(goalId: string) {
  await api.delete(`/api/goals/${encodeURIComponent(goalId)}`);
}

export type ConsentType = "terms_of_service" | "privacy_policy" | "plaid_data_sharing";

export type ConsentStatus = {
  current_versions: Record<string, string>;
  outstanding: ConsentType[];
  history: Array<{
    consent_type: ConsentType;
    version: string;
    action: "granted" | "revoked";
    source: string;
    institution_name: string | null;
    recorded_at: string;
  }>;
};

export async function fetchConsents() {
  const response = await api.get<ConsentStatus>("/api/consents", { timeout: 15000 });
  return response.data;
}

export async function acceptConsents(consentTypes: ConsentType[], versions: Record<string, string>) {
  const response = await api.post<ConsentStatus>("/api/consents/accept", { consent_types: consentTypes, versions });
  return response.data;
}

export type FireAssumptionsPayload = {
  age: number; assets: number; savings: number; spending: number; income: number;
  returnRate: number; inflation: number; withdrawal: number; horizon: number;
};

export async function fetchFireAssumptions() {
  const response = await api.get<{ assumptions: FireAssumptionsPayload | null; updated_at: string | null }>("/api/fire", { timeout: 15000 });
  return response.data.assumptions;
}

export async function saveFireAssumptions(assumptions: FireAssumptionsPayload) {
  await api.put("/api/fire", assumptions);
}

export type OnboardingStatus = { status: "completed" | "skipped" | null; answers: Record<string, string[]>; updated_at: string | null };

export async function fetchOnboarding() {
  const response = await api.get<OnboardingStatus>("/api/onboarding", { timeout: 15000 });
  return response.data;
}

export async function saveOnboarding(status: "completed" | "skipped", answers: Record<string, string[]> = {}) {
  const response = await api.put<OnboardingStatus>("/api/onboarding", { status, answers }, { timeout: 15000 });
  return response.data;
}

/** Whether the signed-in user may see admin tools (the server enforces access separately). */
export async function fetchAdminStatus() {
  const response = await api.get<{ is_admin: boolean }>("/api/admin/me", { timeout: 15000 });
  return response.data.is_admin;
}

/** Stops plan-limit emails; the token comes from the email's unsubscribe link. */
export async function unsubscribeFromEmails(token: string) {
  const response = await api.post<{ unsubscribed: boolean }>(`/api/email/unsubscribe?token=${encodeURIComponent(token)}`);
  return response.data;
}
