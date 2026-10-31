import { fetchCsvDirectory, getErrorMessage, importCsvDirectory } from "./api";
import type { CsvImportSummary } from "../types/import";
import { supportsFolderImports } from "./workspaceMode";

export type LaunchImportResult =
  | { status: "skipped"; reason: "no_directory" | "no_files" | "hosted" }
  | { status: "imported"; summary: CsvImportSummary }
  | { status: "failed"; message: string };

export type ImportFeedback = {
  error: string | null;
  notice: string | null;
};

function isNoFilesImportError(message: string) {
  return (
    message.includes("No CSV files found") ||
    message.includes("No CSV or PDF files found") ||
    message.includes("No CSV, PDF, OFX, or QFX files found")
  );
}

export function formatImportNotice(summary: CsvImportSummary, noticeVerb: string) {
  const fileLabel = `${summary.files_processed} file${summary.files_processed === 1 ? "" : "s"}`;
  const transactionLabel = `${summary.transactions} transaction${summary.transactions === 1 ? "" : "s"}`;
  return `${noticeVerb} ${fileLabel} (${transactionLabel}) from your watch folder.`;
}

export async function resolveImportFeedback(
  importResult: LaunchImportResult,
  noticeVerb: string
): Promise<ImportFeedback> {
  if (importResult.status === "imported") {
    return {
      error: null,
      notice: formatImportNotice(importResult.summary, noticeVerb)
    };
  }

  if (importResult.status === "failed") {
    return { error: importResult.message, notice: null };
  }

  return {
    error: null,
    notice: null
  };
}

export async function runLaunchCsvImport(): Promise<LaunchImportResult> {
  if (!supportsFolderImports()) return { status: "skipped", reason: "hosted" };
  try {
    const settings = await fetchCsvDirectory();
    if (!settings.directory_path?.trim()) {
      return { status: "skipped", reason: "no_directory" };
    }

    const summary = await importCsvDirectory();
    if (summary.files_processed === 0) {
      return { status: "skipped", reason: "no_files" };
    }
    return { status: "imported", summary };
  } catch (error) {
    const message = getErrorMessage(error);
    if (isNoFilesImportError(message)) {
      return { status: "skipped", reason: "no_files" };
    }
    return { status: "failed", message };
  }
}
