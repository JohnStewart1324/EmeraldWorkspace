import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Copy, Eye, FolderOpen, FileUp, Trash2, Upload, X } from "lucide-react";
import {
  clearImportedData,
  fetchCsvDirectory,
  fetchImportInbox,
  getErrorMessage,
  importCsvDirectory,
  importCsvFiles,
  removeImportLibraryItem,
  reprocessImport,
  retryFailedImport,
  saveCsvDirectory
} from "../lib/api";
import { cognitoConfigured } from "../lib/auth";
import type { CsvImportSummary, ImportInbox } from "../types/import";
import { StatementUploadError, type UploadProgress } from "../lib/sequentialUploads";

type ImportPanelProps = {
  open: boolean;
  onClose: () => void;
  onImported: () => Promise<void>;
};

const CSV_INSTITUTIONS = [
  "Fidelity",
  "Chase",
  "IQ Credit Union",
  "Charles Schwab",
  "Vanguard",
  "E*TRADE",
  "Bank of America",
  "Wells Fargo",
  "Capital One",
] as const;

export function ImportPanel({ open, onClose, onImported }: ImportPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [selectedInstitution, setSelectedInstitution] = useState("");
  const [rejectedFiles, setRejectedFiles] = useState<string[]>([]);
  const [directoryInput, setDirectoryInput] = useState("");
  const [importing, setImporting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<CsvImportSummary | null>(null);
  const [clearSummary, setClearSummary] = useState<string | null>(null);
  const [inbox, setInbox] = useState<ImportInbox | null>(null);
  const latestImportRef = useRef<string | null>(null);

  const isDesktop = Boolean(window.portfolioDesktop);
  const isWebsite = cognitoConfigured() || !isDesktop;
  const canBrowseDirectory = Boolean(window.portfolioDesktop?.selectCsvDirectory);

  useEffect(() => {
    if (!open || isWebsite) return;
    void fetchCsvDirectory()
      .then((settings) => {
        setDirectoryInput(settings.directory_path ?? "");
      })
      .catch(() => setDirectoryInput(""));
  }, [open, isWebsite]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function refreshInbox() {
      try {
        const nextInbox = await fetchImportInbox();
        if (cancelled) return;
        setInbox(nextInbox);
        const latest = nextInbox.items.find((item) => item.imported_at)?.imported_at ?? null;
        if (latestImportRef.current && latest && latest !== latestImportRef.current) {
          await onImported();
        }
        latestImportRef.current = latest;
      } catch {
        // The main error state already reports backend connectivity failures.
      }
    }
    void refreshInbox();
    const timer = window.setInterval(() => void refreshInbox(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [onImported, open]);

  if (!open) return null;

  async function handleRetryImport(fileId: string) {
    setImporting(true);
    setError(null);
    try {
      const result = await retryFailedImport(fileId);
      setSummary(result.files_processed ? result : null);
      setInbox(await fetchImportInbox());
      if (!result.files_processed) setError("The import still needs attention. See its inbox message.");
      await onImported();
    } catch (retryError) {
      setError(getErrorMessage(retryError));
    } finally {
      setImporting(false);
    }
  }

  async function handleReprocessImport(fileId: string) {
    setImporting(true);
    setError(null);
    try {
      const result = await reprocessImport(fileId);
      setSummary(result.files_processed ? result : null);
      setInbox(await fetchImportInbox());
      if (!result.files_processed) setError("The file could not be reprocessed. See its inbox message.");
      await onImported();
    } catch (reprocessError) {
      setError(getErrorMessage(reprocessError));
    } finally {
      setImporting(false);
    }
  }

  async function handleRemoveLibraryItem(fileId: string, fileName: string) {
    setImporting(true);
    setError(null);
    setClearSummary(null);
    try {
      await removeImportLibraryItem(fileId);
      setInbox(await fetchImportInbox());
      setClearSummary(`Removed ${fileName} from your import library.`);
    } catch (removeError) {
      setError(getErrorMessage(removeError));
    } finally {
      setImporting(false);
    }
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const allowedExtensions = [".csv", ".pdf", ".ofx", ".qfx"];
    const accepted: File[] = [];
    const rejected: string[] = [];
    for (const file of Array.from(event.target.files ?? [])) {
      const supported = allowedExtensions.some((extension) => file.name.toLowerCase().endsWith(extension));
      if (!supported || file.size > 25 * 1024 * 1024) rejected.push(file.name);
      else accepted.push(file);
    }
    const files = accepted;
    setSelectedFiles(files);
    if (!files.some((file) => file.name.toLowerCase().endsWith(".csv"))) {
      setSelectedInstitution("");
    }
    setRejectedFiles(rejected);
    setError(null);
    setSummary(null);
    setClearSummary(null);
  }

  async function handleBrowseDirectory() {
    setError(null);
    if (!window.portfolioDesktop?.selectCsvDirectory) {
      setError("Folder browsing is only available in the desktop app.");
      return;
    }

    try {
      const pickedPath = await window.portfolioDesktop.selectCsvDirectory();
      if (!pickedPath) return;
      setDirectoryInput(pickedPath);
      await saveCsvDirectory(pickedPath);
    } catch (chooseError) {
      setError(getErrorMessage(chooseError));
    }
  }

  async function handleSaveDirectory() {
    const path = directoryInput.trim();
    if (!path) {
      setError("Enter a folder path first.");
      return;
    }

    setError(null);
    try {
      const saved = await saveCsvDirectory(path);
      setDirectoryInput(saved.directory_path ?? path);
    } catch (saveError) {
      setError(getErrorMessage(saveError));
    }
  }

  async function handleImportDirectory() {
    const path = directoryInput.trim();
    if (!path) {
      setError("Enter or browse to an import folder first.");
      return;
    }

    setImporting(true);
    setError(null);
    try {
      await saveCsvDirectory(path);
      const result = await importCsvDirectory();
      setSummary(result.files_processed ? result : null);
      setClearSummary(
        result.files_processed ? null : "No new files were found. Existing and duplicate files were skipped."
      );
      await onImported();
    } catch (importError) {
      setError(getErrorMessage(importError));
    } finally {
      setImporting(false);
    }
  }

  async function handleImportFiles() {
    if (!selectedFiles.length) {
      setError("Select at least one Fidelity, Chase, OFX, or QFX file.");
      return;
    }
    const hasCsv = selectedFiles.some((file) => file.name.toLowerCase().endsWith(".csv"));
    if (hasCsv && !selectedInstitution) {
      setError("Select the institution that provided the CSV file before importing.");
      return;
    }

    setImporting(true);
    setError(null);
    setSummary(null);
    setClearSummary(null);
    try {
      const result = await importCsvFiles(
        selectedFiles,
        setUploadProgress,
        selectedInstitution || undefined,
      );
      setSummary(result.files_processed ? result : null);
      setClearSummary(
        result.files_processed
          ? null
          : "No new files were imported. Matching content was already on your account."
      );
      setSelectedFiles([]);
      setSelectedInstitution("");
      if (inputRef.current) inputRef.current.value = "";
      setInbox(await fetchImportInbox());
      await onImported();
    } catch (importError) {
      if (importError instanceof StatementUploadError) {
        setSelectedFiles(importError.remainingFiles as File[]);
        setSummary(importError.summary.files_processed ? importError.summary : null);
        setError(`${(importError.failedFile as File).name}: ${getErrorMessage(importError.cause)}`);
        if (importError.completedCount) {
          try {
            setInbox(await fetchImportInbox());
            await onImported();
          } catch {
            // Never replace the original upload error or discard completed imports.
          }
        }
      } else {
        setError(getErrorMessage(importError));
      }
    } finally {
      setUploadProgress(null);
      setImporting(false);
    }
  }

  function handleClose() {
    setSelectedFiles([]);
    setSelectedInstitution("");
    setRejectedFiles([]);
    setError(null);
    setSummary(null);
    setClearSummary(null);
    if (inputRef.current) {
      inputRef.current.value = "";
    }
    onClose();
  }

  async function handleClearImportedData() {
    const confirmed = window.confirm(
      "Clear imported portfolio data from this account? Source files in your library stay available for re-import."
    );
    if (!confirmed) return;

    setImporting(true);
    setError(null);
    setSummary(null);
    try {
      const result = await clearImportedData();
      setSelectedFiles([]);
      setSelectedInstitution("");
      if (inputRef.current) {
        inputRef.current.value = "";
      }
      setClearSummary(
        `Cleared ${result.accounts} account${result.accounts === 1 ? "" : "s"}, ${result.holdings} holding snapshot${result.holdings === 1 ? "" : "s"}, and ${result.transactions} transaction${result.transactions === 1 ? "" : "s"}.`
      );
      await onImported();
    } catch (clearError) {
      setError(getErrorMessage(clearError));
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="app-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="import-dialog surface flex w-full max-w-xl flex-col overflow-hidden" role="dialog" aria-modal="true" aria-labelledby="import-title">
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-ink-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center bg-primary-50 text-primary-700">
              <Upload size={18} aria-hidden="true" />
            </div>
            <div>
              <h2 id="import-title" className="text-base font-semibold text-ink-900">
                Import Files
              </h2>
              <p className="text-sm text-ink-500">
                Uploads are saved to your account. You only need each file once.
              </p>
            </div>
          </div>
          <button className="icon-button" onClick={handleClose} title="Close import" disabled={importing}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="import-dialog-body min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5">
          <div className="border border-dashed border-ink-300 bg-white px-4 py-6 text-center">
            <FileUp size={24} className="mx-auto text-primary-700" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold text-ink-900">Upload statement files</p>
            <p className="mt-1 text-sm text-ink-500">
              Fidelity, Chase, Schwab, Vanguard, E*TRADE, Bank of America, Wells Fargo, and Capital One CSVs,
              plus banking OFX/QFX files. Parsed holdings and
              transactions stay on your account after you sign in again.
            </p>
            <button
              className="secondary-button mt-4"
              onClick={() => inputRef.current?.click()}
              disabled={importing}
            >
              Choose Files
            </button>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.pdf,.ofx,.qfx,text/csv,application/pdf,application/x-ofx"
              multiple
              className="hidden"
              onChange={handleFileChange}
            />
          </div>

          <SelectedImportFiles files={selectedFiles} />
          {selectedFiles.some((file) => file.name.toLowerCase().endsWith(".csv")) ? (
            <section
              className="border border-primary-200 bg-primary-50/40 px-4 py-4"
              aria-labelledby="csv-institution-label"
            >
              <label
                id="csv-institution-label"
                htmlFor="csv-institution"
                className="block text-sm font-semibold text-ink-900"
              >
                Which institution provided this CSV?
              </label>
              <p className="mt-1 text-xs text-ink-500">
                Choose the institution shown in the export so it is sent to the correct parser.
              </p>
              <select
                id="csv-institution"
                className="settings-input mt-3"
                value={selectedInstitution}
                onChange={(event) => setSelectedInstitution(event.target.value)}
                disabled={importing}
                required
              >
                <option value="">Select an institution</option>
                {CSV_INSTITUTIONS.map((institution) => (
                  <option key={institution} value={institution}>{institution}</option>
                ))}
              </select>
              <p className="mt-2 text-xs text-ink-500">
                For CSVs from different institutions, upload them separately.
              </p>
            </section>
          ) : null}
          {rejectedFiles.length ? (
            <p className="border border-amber-300/50 bg-amber-950/20 px-3 py-2 text-xs text-amber-200" role="status">
              Skipped {rejectedFiles.length} file{rejectedFiles.length === 1 ? "" : "s"}: unsupported type or larger than 25 MB. Choose CSV, PDF, OFX, or QFX files.
            </p>
          ) : null}
          {uploadProgress ? (
            <p role="status" aria-live="polite" className="break-words text-sm text-primary-800">
              Importing {uploadProgress.current} of {uploadProgress.total}: {uploadProgress.fileName}
            </p>
          ) : null}

          {inbox ? (
            <section className="border border-ink-200 bg-ink-50 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-ink-900">
                    <span>Your import library</span>
                    <span
                      className="rounded-full border border-primary-200 bg-primary-50 px-2 py-0.5 text-[0.65rem] font-medium text-primary-800"
                      aria-label={`${inbox.items.length} imported item${inbox.items.length === 1 ? "" : "s"}`}
                    >
                      {inbox.items.length}
                    </span>
                  </h3>
                  <p className="mt-1 text-xs text-ink-500">
                    {isWebsite
                      ? "Saved with your account for retries and history"
                      : inbox.watching
                        ? `Watching ${inbox.directory_path}`
                        : "Upload history for this account"}
                  </p>
                </div>
                <Eye size={18} className="text-primary-700" aria-hidden="true" />
              </div>
              <div className="import-file-scroll mt-3 max-h-48 space-y-2 overflow-y-auto overscroll-contain" role="region" aria-label="Import history" tabIndex={0}>
                {inbox.items.length ? (
                  inbox.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-2 border border-ink-200 bg-white px-3 py-2"
                    >
                      {item.status === "imported" ? (
                        <CheckCircle2 size={16} className="shrink-0 text-primary-700" />
                      ) : item.status === "duplicate" ? (
                        <Copy size={16} className="shrink-0 text-ink-500" />
                      ) : item.status === "error" ? (
                        <AlertCircle size={16} className="shrink-0 text-red-500" />
                      ) : (
                        <Upload size={16} className="shrink-0 text-ink-500" />
                      )}
                      <div className="min-w-0 flex-1 basis-40">
                        <p className="truncate text-sm font-medium text-ink-900">{item.file_name}</p>
                        <p className="break-words text-xs text-ink-500">
                          {item.status}
                          {item.message ? ` · ${item.message}` : ""}
                        </p>
                      </div>
                      <div className="ml-auto flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          className="secondary-button px-2 text-xs"
                          disabled={importing}
                          onClick={() => void handleRetryImport(item.id)}
                        >
                          Retry
                        </button>
                        {item.status === "imported" && /positions/i.test(item.file_name) ? (
                          <button
                            type="button"
                            className="secondary-button px-2 text-xs"
                            disabled={importing}
                            onClick={() => void handleReprocessImport(item.id)}
                          >
                            Reprocess
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="import-library-remove"
                          disabled={importing}
                          title={`Remove ${item.file_name}`}
                          aria-label={`Remove ${item.file_name}`}
                          onClick={() => void handleRemoveLibraryItem(item.id, item.file_name)}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-ink-500">Upload a supported file to start your library.</p>
                )}
              </div>
            </section>
          ) : null}

          {!isWebsite ? (
            <section className="border border-ink-200 bg-ink-50 p-4">
              <div className="flex items-start gap-3">
                <FolderOpen size={20} className="mt-0.5 text-primary-700" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-semibold text-ink-900">Desktop import folder</h3>
                  <p className="mt-1 text-sm text-ink-500">
                    Optional local folder watch. Files are also stored in your account library.
                  </p>
                  <input
                    className="settings-input mt-3"
                    type="text"
                    value={directoryInput}
                    placeholder="C:\Users\you\Documents\Emerald\Imports"
                    onChange={(event) => setDirectoryInput(event.target.value)}
                    disabled={importing}
                  />
                  <div className="mt-3 flex flex-wrap gap-2">
                    {canBrowseDirectory ? (
                      <button
                        className="secondary-button"
                        onClick={() => void handleBrowseDirectory()}
                        disabled={importing}
                      >
                        Browse Folder
                      </button>
                    ) : null}
                    <button
                      className="secondary-button"
                      onClick={() => void handleSaveDirectory()}
                      disabled={importing || !directoryInput.trim()}
                    >
                      Save Folder Path
                    </button>
                    <button
                      className="command-button"
                      onClick={() => void handleImportDirectory()}
                      disabled={importing || !directoryInput.trim()}
                    >
                      Import All From Folder
                    </button>
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          {summary ? (
            <div className="border border-primary-500/25 bg-primary-50 px-3 py-3 text-sm text-primary-800">
              <p className="font-semibold">{error ? "Some files imported" : "Import complete"}</p>
              <p className="mt-1">
                Processed {summary.files_processed} file{summary.files_processed === 1 ? "" : "s"}.
                Latest snapshot includes {summary.accounts} account
                {summary.accounts === 1 ? "" : "s"} and {summary.holdings} holdings.
              </p>
            </div>
          ) : null}

          {clearSummary ? (
            <div className="border border-primary-500/25 bg-primary-50 px-3 py-3 text-sm text-primary-800">
              {clearSummary}
            </div>
          ) : null}

          {error ? (
            <div className="border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
              {error}
            </div>
          ) : null}
        </div>

        <div className="import-dialog-footer grid shrink-0 grid-cols-2 gap-2 border-t border-ink-200 px-4 py-3 sm:flex sm:flex-wrap sm:justify-end sm:px-5 sm:py-4">
          <button
            className="secondary-button sm:mr-auto"
            onClick={() => void handleClearImportedData()}
            disabled={importing}
          >
            Clear Portfolio Data
          </button>
          <button className="secondary-button" onClick={handleClose} disabled={importing}>
            Close
          </button>
          <button
            className="command-button order-first col-span-2 justify-center sm:order-none"
            onClick={() => void handleImportFiles()}
            disabled={importing || !selectedFiles.length}
          >
            {importing ? "Importing..." : "Import Selected Files"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function SelectedImportFiles({ files }: {
  files: ReadonlyArray<Pick<File, "name" | "size" | "lastModified">>;
}) {
  if (!files.length) return null;
  return (
    <ul className="import-file-scroll max-h-48 space-y-2 overflow-y-auto overscroll-contain"
      aria-label="Selected files" tabIndex={0}>
      {files.map((file, index) => (
        <li key={`${file.name}-${file.lastModified}-${index}`}
          className="flex items-center justify-between border border-ink-200 bg-white px-3 py-2 text-sm">
          <span className="min-w-0 truncate font-medium text-ink-900" title={file.name}>{file.name}</span>
          <span className="ml-3 shrink-0 text-ink-500">{(file.size / 1024).toFixed(1)} KB</span>
        </li>
      ))}
    </ul>
  );
}
