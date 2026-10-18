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
