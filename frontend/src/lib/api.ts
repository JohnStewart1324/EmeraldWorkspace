import axios from "axios";
import type { LinkTokenResponse, PortfolioDashboard, SyncSummary, Transaction, CheckingStatement, Account, PortfolioAIAnalysis } from "../types/portfolio";
import type { ActivityMonthOption } from "../lib/activityPeriods";
import type {
  CsvDirectorySettings,
  CsvImportSummary,
  ImportDataClearSummary,
  ImportInbox
} from "../types/import";
import type { MarketRange, SecurityMarketData } from "../types/market";
import { supportsFolderImports, validateApiTransport } from "./workspaceMode";
import { uploadStatementsSequentially, type UploadProgress } from "./sequentialUploads";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000",
  timeout: 15000
});

let identityTokenProvider: (() => Promise<string | null>) | null = null;

// The website's authentication provider supplies refreshed ID tokens here.
// Never send a caller-selected user ID to determine record ownership.
export function setIdentityTokenProvider(provider: (() => Promise<string | null>) | null) {
  identityTokenProvider = provider;
}

api.interceptors.request.use(async (config) => {
  if (typeof window !== "undefined") validateApiTransport(config.baseURL ?? "", window.location.protocol);
  const token = await identityTokenProvider?.();
  if (token) config.headers.set("Authorization", `Bearer ${token}`);
  return config;
});

export async function fetchDashboardBatch() {
  try {
    const response = await api.get<{
      data_source: string;
      accounts: Account[];
      dashboards: Record<string, PortfolioDashboard>;
    }>("/api/portfolio/dashboard/batch", {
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
    params: accountId ? { account_id: accountId } : undefined,
    timeout: 45000
  });
  return response.data;
}

export async function analyzePortfolio(accountId?: string | null) {
  const response = await api.post<PortfolioAIAnalysis>("/api/portfolio/analysis", {
    account_id: accountId ?? null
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

export async function chatWithEmeraldAI(accountId: string | null, message: string) {
  const response = await api.post<PortfolioAIChatResponse>("/api/portfolio/chat", {
    account_id: accountId,
    message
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

export async function exchangeFidelityPublicToken(publicToken: string, institutionName?: string | null) {
  await api.post("/api/integrations/fidelity/exchange-public-token", {
    public_token: publicToken,
    institution_name: institutionName?.trim() || undefined
  });
}

export async function syncFidelity() {
  const response = await api.post<SyncSummary>("/api/integrations/fidelity/sync");
  return response.data;
}

export async function resetFidelityConnection() {
  await api.post("/api/integrations/fidelity/reset");
}

export async function importCsvFiles(files: File[], onProgress?: (progress: UploadProgress) => void) {
  return uploadStatementsSequentially(files, async (file) => {
    const formData = new FormData();
    formData.append("files", file);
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

export async function createBillingCheckout(planId: "plus" | "pro", interval: "month" | "year") {
  const response = await api.post<{ url: string }>("/api/billing/checkout", {
    plan_id: planId,
    interval
  }, { timeout: 30000 });
  return response.data;
}

export type BillingSubscription = {
  plan_id: "basic" | "plus" | "pro";
  status: string;
  interval: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
};

export async function fetchBillingSubscription() {
  const response = await api.get<BillingSubscription>("/api/billing/subscription", { timeout: 15000 });
  return response.data;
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
