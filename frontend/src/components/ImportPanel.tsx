import { useEffect, useRef, useState } from "react";
import { FolderOpen, FileUp, Upload, X } from "lucide-react";
import {
  clearImportedData,
  fetchCsvDirectory,
  getErrorMessage,
  importCsvDirectory,
  importCsvFiles,
  saveCsvDirectory
} from "../lib/api";
import type { CsvImportSummary } from "../types/import";

type ImportPanelProps = {
  open: boolean;
  onClose: () => void;
  onImported: () => Promise<void>;
};

export function ImportPanel({ open, onClose, onImported }: ImportPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [directoryInput, setDirectoryInput] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<CsvImportSummary | null>(null);
  const [clearSummary, setClearSummary] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    void fetchCsvDirectory()
      .then((settings) => {
        setDirectoryInput(settings.directory_path ?? "");
      })
      .catch(() => setDirectoryInput(""));
  }, [open]);

  const canBrowseDirectory = Boolean(window.portfolioDesktop?.selectCsvDirectory);

  if (!open) return null;

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []).filter((file) =>
      [".csv", ".pdf"].some((extension) => file.name.toLowerCase().endsWith(extension))
    );
    setSelectedFiles(files);
    setError(null);
    setSummary(null);
    setClearSummary(null);
  }

  async function handleBrowseDirectory() {
    setError(null);
    if (!window.portfolioDesktop?.selectCsvDirectory) {
      setError("Type the folder path below, or launch with npm run electron:dev to browse for a folder.");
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
      setSummary(result);
      setClearSummary(null);
      await onImported();
    } catch (importError) {
      setError(getErrorMessage(importError));
    } finally {
      setImporting(false);
    }
  }

  async function handleImportFiles() {
    if (!selectedFiles.length) {
      setError("Select at least one Fidelity or Chase CSV/PDF file.");
      return;
    }

    setImporting(true);
    setError(null);
    try {
      const result = await importCsvFiles(selectedFiles);
      setSummary(result);
      setClearSummary(null);
      await onImported();
    } catch (importError) {
      setError(getErrorMessage(importError));
    } finally {
      setImporting(false);
    }
  }

  function handleClose() {
    setSelectedFiles([]);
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
      "Clear all locally imported Fidelity CSV, Chase CSV, and Chase PDF data from this database?"
    );
    if (!confirmed) return;

    setImporting(true);
    setError(null);
    setSummary(null);
    try {
      const result = await clearImportedData();
      setSelectedFiles([]);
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="surface w-full max-w-xl" role="dialog" aria-labelledby="import-title">
        <div className="flex items-start justify-between gap-4 border-b border-ink-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 items-center justify-center bg-primary-50 text-primary-700"
              
            >
              <Upload size={18} aria-hidden="true" />
            </div>
            <div>
              <h2 id="import-title" className="text-base font-semibold text-ink-900">
                Import Files
              </h2>
              <p className="text-sm text-ink-500">
                Upload Fidelity or Chase files, or import an entire folder by date
              </p>
            </div>
          </div>
          <button className="icon-button" onClick={handleClose} title="Close import">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5">
          <section className="border border-ink-200 bg-ink-50 p-4" >
            <div className="flex items-start gap-3">
              <FolderOpen size={20} className="mt-0.5 text-primary-700" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-ink-900">Import folder</h3>
                <p className="mt-1 text-sm text-ink-500">
                  All `.csv` and `.pdf` files in the folder are sorted oldest-first and imported to build history.
                  Saved folders auto-import when the app launches.
                </p>
                <input
                  className="settings-input mt-3"
                  type="text"
                  value={directoryInput}
                  placeholder="C:\Users\you\Documents\Fidelity CSVs"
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
                {!canBrowseDirectory ? (
                  <p className="mt-2 text-xs text-ink-500">
                    Paste the full folder path above. Use `npm run electron:dev` for a folder picker.
                  </p>
                ) : null}
              </div>
            </div>
          </section>

          <div
            className="border border-dashed border-ink-300 bg-white px-4 py-6 text-center"
            
          >
            <FileUp size={24} className="mx-auto text-primary-700" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold text-ink-900">Or pick individual files</p>
            <p className="mt-1 text-sm text-ink-500">
              Fidelity positions/activity, Chase checking CSVs, and Chase checking statement PDFs are supported.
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
              accept=".csv,.pdf,text/csv,application/pdf"
              multiple
              className="hidden"
              onChange={handleFileChange}
            />
          </div>

          {selectedFiles.length ? (
            <ul className="space-y-2">
              {selectedFiles.map((file) => (
                <li
                  key={`${file.name}-${file.lastModified}`}
                  className="flex items-center justify-between border border-ink-200 bg-white px-3 py-2 text-sm"
                  
                >
                  <span className="truncate font-medium text-ink-900">{file.name}</span>
                  <span className="ml-3 shrink-0 text-ink-500">{(file.size / 1024).toFixed(1)} KB</span>
                </li>
              ))}
            </ul>
          ) : null}

          {summary ? (
            <div
              className="border border-primary-500/25 bg-primary-50 px-3 py-3 text-sm text-primary-800"
              
            >
              <p className="font-semibold">Import complete</p>
              <p className="mt-1">
                Processed {summary.files_processed} file{summary.files_processed === 1 ? "" : "s"} in date
                order. Latest snapshot includes {summary.accounts} account
                {summary.accounts === 1 ? "" : "s"} and {summary.holdings} holdings.
              </p>
            </div>
          ) : null}

          {clearSummary ? (
            <div
              className="border border-primary-500/25 bg-primary-50 px-3 py-3 text-sm text-primary-800"
              
            >
              {clearSummary}
            </div>
          ) : null}

          {error ? (
            <div className="border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300" >
              {error}
            </div>
          ) : null}
        </div>

        <div className="flex justify-end gap-2 border-t border-ink-200 px-5 py-4">
          <button className="secondary-button mr-auto" onClick={() => void handleClearImportedData()} disabled={importing}>
            Clear Local Imports
          </button>
          <button className="secondary-button" onClick={handleClose} disabled={importing}>
            Close
          </button>
          <button
            className="command-button"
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
