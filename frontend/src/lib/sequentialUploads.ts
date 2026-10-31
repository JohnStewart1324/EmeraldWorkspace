import type { CsvImportSummary } from "../types/import";

export type UploadProgress = { current: number; total: number; fileName: string };

export class StatementUploadError<TFile> extends Error {
  constructor(
    public readonly failedFile: TFile,
    public readonly remainingFiles: TFile[],
    public readonly completedCount: number,
    public readonly summary: CsvImportSummary,
    public readonly cause: unknown
  ) {
    super("Statement upload stopped. Completed uploads have been kept.");
    this.name = "StatementUploadError";
  }
}

/** Keep each request small and serialize imports into the same account. */
export async function uploadStatementsSequentially<TFile extends { name: string }>(
  files: readonly TFile[],
  uploadOne: (file: TFile) => Promise<CsvImportSummary>,
  onProgress?: (progress: UploadProgress) => void
): Promise<CsvImportSummary> {
  const summary: CsvImportSummary = {
    files_processed: 0, accounts: 0, securities: 0, holdings: 0, transactions: 0, files: []
  };
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    onProgress?.({ current: index + 1, total: files.length, fileName: file.name });
    let result: CsvImportSummary;
    try {
      result = await uploadOne(file);
    } catch (cause) {
      throw new StatementUploadError(file, files.slice(index), index, summary, cause);
    }
    summary.files_processed += result.files_processed;
    // These counts describe the latest snapshots, not new distinct accounts.
    summary.accounts = Math.max(summary.accounts, result.accounts);
    summary.securities = Math.max(summary.securities, result.securities);
    summary.holdings += result.holdings;
    summary.transactions += result.transactions;
    summary.files.push(...result.files);
  }
  return summary;
}
