import { isDemoMode } from "../lib/demoMode";
import { trackAnalyticsEvent } from "../lib/analytics";
import { useEffect, useId, useRef, useState } from "react";
import { Download } from "lucide-react";
import { fetchCheckingStatements, fetchDashboard, fetchTransactions, sendPortfolioReportEmail } from "../lib/api";
import { formatAccountLabel } from "../lib/accounts";
import { formatDate, formatMoney } from "../lib/format";
import { type PortfolioCache } from "../lib/portfolioCache";
import { emptyDashboard } from "../lib/emptyState";
import { addAIAnalysisToReport, buildPortfolioReport, buildReportSummaryEmail, currentReportTheme, downloadTextFile, type CheckingReportAccount } from "../lib/portfolioReport";
import type { Account, PortfolioAIAnalysis, PortfolioDashboard, Transaction } from "../types/portfolio";

type ExportFormat = "csv" | "excel" | "json" | "pdf" | "ai-report" | "ai-email";
type PlanId = "basic" | "plus" | "pro";

/** Formats that need a paid plan, and which plans include them. */
const FORMAT_PLANS: Partial<Record<ExportFormat, { plans: PlanId[]; label: string }>> = {
  excel: { plans: ["pro"], label: "Pro" },
  "ai-email": { plans: ["plus", "pro"], label: "Plus" }
};

export function formatLockedFor(format: ExportFormat, plan: PlanId) {
  const rule = FORMAT_PLANS[format];
  return Boolean(rule && !rule.plans.includes(plan));
}

type Props = {
  accounts: Account[];
  selectedAccountId: string | null;
  dashboard: PortfolioDashboard;
  portfolioCache: PortfolioCache | null;
  analysis?: PortfolioAIAnalysis | null;
  onGenerateAnalysis: () => Promise<PortfolioAIAnalysis>;
  /** The user's current plan; some formats need Plus or Pro. */
  plan?: PlanId;
  onUpgrade?: () => void;
  /** The public demo shows the export menu but keeps downloads switched off. */
  demo?: boolean;
  disabled?: boolean;
  onNotice?: (message: string) => void;
  onError?: (message: string) => void;
};

export function DataExportButton({
  accounts,
  selectedAccountId,
  dashboard,
  portfolioCache,
  analysis = null,
  onGenerateAnalysis,
  plan = "basic",
  onUpgrade,
  demo = false,
  disabled = false,
  onNotice,
  onError
}: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [format, setFormat] = useState<ExportFormat>("csv");
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const demoLocked = demo;

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function snapshot() {
    const account = accounts.find((item) => item.id === selectedAccountId) ?? null;
    const selectedDashboard = selectedAccountId
      ? portfolioCache?.dashboards.get(selectedAccountId) ?? dashboard
      : emptyDashboard;
    const transactions = selectedAccountId ? portfolioCache?.transactions.get(selectedAccountId) ?? [] : [];
    return { account, dashboard: selectedDashboard, transactions };
  }

  function fileStem() {
    const accountLabel = (accounts.find((item) => item.id === selectedAccountId)?.name ?? "account")
          .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return `emerald-${accountLabel}-${new Date().toISOString().slice(0, 10)}`;
  }

  async function handleExport() {
    if (busy || formatLockedFor(format, plan) || demoLocked) return;
    setBusy(true);
    try {
      const data = snapshot();
      if (!data.account || !selectedAccountId) throw new Error("Select an account before exporting.");
      if (format === "ai-email") {
        // Totals only: account names, holdings, activity and AI insights stay in the app.
        const checkingBalances = data.account.account_type === "checking"
          ? [{
              balance: data.account.balance_current?.amount ?? data.dashboard.cash_value.amount,
              currency: data.account.balance_current?.currency ?? data.dashboard.cash_value.currency
            }]
          : [];
        const summary = buildReportSummaryEmail(data.dashboard, { checkingAccounts: checkingBalances });
        const result = await sendPortfolioReportEmail({ subject: summary.subject, htmlBody: summary.html, textBody: summary.text });
        onNotice?.(`Sent account summary to ${result.delivered_to}`);
      } else if (format === "ai-report") {
        const selectedAnalysis = analysis ?? await onGenerateAnalysis();
        const checking: CheckingReportAccount[] = data.account.account_type === "checking"
          ? [{
              account: data.account,
              // The account's own balance: a checking dashboard's cash figure can be 0.
              balance: data.account.balance_current?.amount ?? data.dashboard.cash_value.amount,
              currency: data.account.balance_current?.currency ?? data.dashboard.cash_value.currency,
              transactions: data.transactions,
              statements: await fetchCheckingStatements(data.account.id)
            }]
          : [];
        const report = addAIAnalysisToReport(buildPortfolioReport(data.dashboard, {
          accountLabel: formatAccountLabel(data.account),
          checkingAccounts: checking,
          theme: currentReportTheme()
        }), selectedAnalysis);
        downloadTextFile(report.fileName, report.html, "text/html;charset=utf-8");
        onNotice?.(`Downloaded ${report.fileName}`);
      } else if (format === "pdf") {
        openPrintWindow(data.dashboard, data.account, data.transactions);
        onNotice?.("Print dialog opened. Choose Save as PDF to create the PDF export.");
      } else if (format === "csv") {
        download(`${fileStem()}.csv`, buildCsv(data.account, data.transactions), "text/csv;charset=utf-8");
        onNotice?.("CSV export downloaded.");
      } else if (format === "excel") {
        const { buildDetailedExcel } = await import("../lib/excelExport");
        const slices = [{
          account: data.account,
          dashboard: await fetchDashboard(data.account.id),
          transactions: await fetchTransactions(data.account.id, { limit: 10000 })
        }];
        const workbook = await buildDetailedExcel(slices);
        const bytes = await workbook.xlsx.writeBuffer();
        downloadBlob(`${fileStem()}.xlsx`, new Blob([new Uint8Array(bytes)], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        }));
        onNotice?.("Detailed Excel workbook downloaded.");
      } else {
        download(`${fileStem()}.json`, JSON.stringify({
          account: data.account,
          dashboard: data.dashboard,
          transactions: data.transactions
        }, null, 2), "application/json;charset=utf-8");
        onNotice?.("JSON export downloaded.");
      }
      trackAnalyticsEvent("report_exported");
      setOpen(false);
    } catch (error) {
      onError?.(error instanceof Error ? error.message : "The export could not be created.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        className="icon-button"
        disabled={disabled || busy || !accounts.length}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={menuId}
        title="Export account data"
        onClick={() => setOpen((value) => !value)}
      >
        <Download size={18} aria-hidden="true" />
        <span className="sr-only">Export account data</span>
      </button>
      {open ? (
      <div id={menuId} role="dialog" aria-label="Export account data" className="portfolio-report-menu absolute right-0 z-30 mt-2 w-72 border border-ink-200 bg-panel p-3 shadow-lg">
          <p className="mb-3 text-sm font-semibold text-ink-900">Export account data</p>
          <p className="mb-3 text-xs text-ink-500">Selected account: <span className="font-semibold text-ink-900">{accounts.find((account) => account.id === selectedAccountId) ? formatAccountLabel(accounts.find((account) => account.id === selectedAccountId)!) : "None"}</span></p>
          <label className="mb-3 block text-xs font-semibold uppercase tracking-wide text-ink-500">
            Format
            <select className="mt-1 w-full border border-ink-200 bg-white px-2 py-2 text-sm font-normal normal-case tracking-normal text-ink-900" value={format} onChange={(event) => setFormat(event.target.value as ExportFormat)}>
              <option value="pdf">PDF (print / save as PDF)</option>
              <option value="excel">Excel (.xlsx){!demo && formatLockedFor("excel", plan) ? " · Pro" : ""}</option>
              <option value="ai-report">Emerald AI report (.html)</option>
              <option value="ai-email">Email summary (totals only){!demo && formatLockedFor("ai-email", plan) ? " · Plus" : ""}</option>
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
            </select>
          </label>
          {demoLocked ? (
            <div className="export-upgrade border border-ink-200 bg-ink-50 p-3 text-sm text-ink-700">
              <p>Downloads and emailed reports are turned off in the demo. Create a free account to export your own data in any of these formats.</p>
              <a className="ui-active mt-2 block w-full px-3 py-2 text-center text-sm font-semibold" href="/sign-up">Create a free account</a>
            </div>
          ) : formatLockedFor(format, plan) ? (
            <div className="export-upgrade border border-ink-200 bg-ink-50 p-3 text-sm text-ink-700">
              <p>
                {format === "excel"
                  ? "Detailed Excel workbooks are included with Pro."
                  : "Emailed reports are included with Plus and Pro."}
              </p>
              {onUpgrade ? (
                <button
                  type="button"
                  className="ui-active mt-2 w-full px-3 py-2 text-sm font-semibold"
                  onClick={() => { setOpen(false); onUpgrade(); }}
                >
                  View plans
                </button>
              ) : null}
            </div>
          ) : (
            <button type="button" className="ui-active w-full px-3 py-2 text-sm font-semibold" disabled={busy} onClick={() => void handleExport()}>{busy ? "Preparing export…" : "Export"}</button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function download(fileName: string, contents: string, mimeType: string) {
  downloadBlob(fileName, new Blob([contents], { type: mimeType }));
}

function downloadBlob(fileName: string, blob: Blob) {
  if (isDemoMode()) return; // Downloads are switched off in the public demo.
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function csvCell(value: unknown) {
  let text = String(value ?? "");
  // Bank descriptions can carry text written by someone else (a payment memo,
  // a merchant name). A leading = + - @ tab or CR makes spreadsheet apps run it
  // as a formula, so text cells starting that way are kept as literal text.
  // Real numbers (such as negative amounts) stay numeric.
  if (typeof value !== "number" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildCsv(account: Account | null, transactions: Transaction[]) {
  const rows = [
    ["Account", "Date", "Description", "Type", "Category", "Amount", "Currency"],
    ...transactions.map((transaction) => [
      account ? formatAccountLabel(account) : transaction.account_name,
      transaction.trade_date,
      transaction.description,
      transaction.transaction_type,
      transaction.category ?? "",
      transaction.amount.amount,
      transaction.amount.currency
    ])
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

function openPrintWindow(dashboard: PortfolioDashboard, account: Account | null, transactions: Transaction[]) {
  const printWindow = window.open("", "_blank");
  if (!printWindow) throw new Error("The PDF window was blocked. Allow pop-ups and try again.");
  const title = account ? formatAccountLabel(account) : "All accounts";
  const rows = transactions.map((transaction) => `<tr><td>${escapeHtml(transaction.trade_date)}</td><td>${escapeHtml(transaction.description)}</td><td>${escapeHtml(transaction.category ?? "")}</td><td>${escapeHtml(formatMoney(transaction.amount))}</td></tr>`).join("");
  printWindow.document.open();
  printWindow.document.write(`<!doctype html><html><head><title>Emerald export — ${escapeHtml(title)}</title><style>body{font:14px Arial;color:#18251f;padding:32px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #b8c8bf;padding:6px;text-align:left}th{background:#eaf3ed}</style></head><body><h1>${escapeHtml(title)}</h1><p>Balance: ${escapeHtml(formatMoney(dashboard.cash_value))}</p><table><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table></body></html>`);
  printWindow.document.close();
  printWindow.focus();
  window.setTimeout(() => {
    printWindow.focus();
    printWindow.print();
  }, 500);
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
