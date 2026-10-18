import axios from "axios";
import type { LinkTokenResponse, PortfolioDashboard, SyncSummary, Transaction, CheckingStatement, Account } from "../types/portfolio";
import type { ActivityMonthOption } from "../lib/activityPeriods";
import type { CsvDirectorySettings, CsvImportSummary, ImportDataClearSummary } from "../types/import";
import type { MarketRange, SecurityMarketData } from "../types/market";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000",
  timeout: 15000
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

export async function createFidelityLinkToken() {
  const response = await api.post<LinkTokenResponse>("/api/integrations/fidelity/link-token", {
    client_user_id: "local-desktop-user"
  });
  return response.data;
}

export async function exchangeFidelityPublicToken(publicToken: string) {
  await api.post("/api/integrations/fidelity/exchange-public-token", {
    public_token: publicToken
  });
}

export async function syncFidelity() {
  const response = await api.post<SyncSummary>("/api/integrations/fidelity/sync");
  return response.data;
}

export async function importCsvFiles(files: File[]) {
  const formData = new FormData();
  for (const file of files) {
    formData.append("files", file);
  }
  const response = await api.post<CsvImportSummary>("/api/import/csv", formData, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 60000
  });
  return response.data;
}

export async function fetchCsvDirectory() {
  const response = await api.get<CsvDirectorySettings>("/api/import/directory");
  return response.data;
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

export async function fetchSecurityMarketData(symbol: string, range: MarketRange = "6mo") {
  const response = await api.get<SecurityMarketData>(`/api/market/securities/${encodeURIComponent(symbol)}`, {
    params: { range },
    timeout: 20000
  });
  return response.data;
}

export function getErrorMessage(error: unknown) {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === "string") return detail;
    if (error.code === "ECONNABORTED") return "The backend request timed out.";
    if (!error.response) return "The backend is not reachable.";
    if (error.response.status >= 500) {
      return "The backend returned an error. Restart it with uvicorn app.main:app --reload from the backend folder.";
    }
    return `Request failed with status ${error.response.status}`;
  }
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}
