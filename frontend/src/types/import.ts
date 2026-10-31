export type CsvImportFileSummary = {
  file_name: string;
  kind: string;
  accounts: number;
  securities: number;
  holdings: number;
  transactions: number;
  imported_at?: string | null;
};

export type CsvImportSummary = {
  files_processed: number;
  accounts: number;
  securities: number;
  holdings: number;
  transactions: number;
  files: CsvImportFileSummary[];
};

export type CsvDirectorySettings = {
  directory_path: string | null;
};

export type ImportInboxItem = {
  id: string;
  file_name: string;
  file_path: string;
  size_bytes: number;
  modified_at: string;
  status: "detected" | "imported" | "duplicate" | "error" | "cleared";
  message: string | null;
  kind: string | null;
  accounts: number;
  holdings: number;
  transactions: number;
  discovered_at: string;
  imported_at: string | null;
};

export type ImportInbox = {
  watching: boolean;
  directory_path: string;
  items: ImportInboxItem[];
};

export type ImportDataClearSummary = {
  accounts: number;
  securities: number;
  holdings: number;
  transactions: number;
};

declare global {
  interface Window {
    portfolioDesktop?: {
      platform: string;
      selectCsvDirectory: () => Promise<string | null>;
    };
  }
}

export {};
