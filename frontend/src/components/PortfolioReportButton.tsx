import { useEffect, useId, useRef, useState } from "react";
import { BrainCircuit, Download, Mail } from "lucide-react";
import { fetchCheckingStatements, getErrorMessage, sendPortfolioReportEmail } from "../lib/api";
import {
  buildPortfolioReport,
  addAIAnalysisToReport,
  buildReportSummaryEmail,
  currentReportTheme,
  downloadTextFile,
  type CheckingReportAccount
} from "../lib/portfolioReport";
import type { Account, PortfolioAIAnalysis, PortfolioDashboard, Transaction } from "../types/portfolio";

export type CheckingReportSource = {
  account: Account;
  balance: number;
  currency: string;
  transactions: Transaction[];
};

type Props = {
  dashboard: PortfolioDashboard;
  checkingAccounts?: CheckingReportSource[];
  accountLabel?: string | null;
  disabled?: boolean;
  analysis?: PortfolioAIAnalysis | null;
  onGenerateAnalysis: () => Promise<PortfolioAIAnalysis>;
  onNotice?: (message: string) => void;
  onError?: (message: string) => void;
};

export function PortfolioReportButton({
  dashboard,
  checkingAccounts = [],
  accountLabel,
  disabled = false,
  analysis = null,
  onGenerateAnalysis,
  onNotice,
  onError
}: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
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

  async function loadCheckingSlices(): Promise<CheckingReportAccount[]> {
    return Promise.all(
      checkingAccounts.map(async (item) => {
        try {
          const statements = await fetchCheckingStatements(item.account.id);
          return { ...item, statements };
        } catch {
          return { ...item, statements: [] };
        }
      })
    );
  }

  async function buildReport() {
    const checking = await loadCheckingSlices();
      return buildPortfolioReport(dashboard, {
      accountLabel,
      checkingAccounts: checking,
      theme: currentReportTheme()
    });
  }

  async function handleDownload() {
    setBusy(true);
    try {
      const report = addAIAnalysisToReport(await buildReport(), analysis ?? await onGenerateAnalysis());
      downloadTextFile(report.fileName, report.html, "text/html;charset=utf-8");
      setOpen(false);
      onNotice?.(`Downloaded ${report.fileName}`);
    } catch (error) {
      onError?.(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleEmail() {
    setBusy(true);
    try {
      // Totals only: the full breakdown and AI insights stay in the app.
      const summary = buildReportSummaryEmail(dashboard, { checkingAccounts });
      const result = await sendPortfolioReportEmail({
        subject: summary.subject,
        htmlBody: summary.html,
        textBody: summary.text
      });
      setOpen(false);
      onNotice?.(`Sent portfolio summary to ${result.delivered_to}`);
    } catch (error) {
      onError?.(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        className="icon-button"
        disabled={disabled || busy}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        title="Emerald AI report"
        onClick={() => setOpen((value) => !value)}
      >
        <BrainCircuit size={18} aria-hidden="true" />
        <span className="sr-only">Emerald AI report</span>
      </button>

      {open ? (
        <div
          id={menuId}
          role="menu"
          className="portfolio-report-menu absolute right-0 z-30 mt-2 w-56 border border-ink-200 bg-panel p-1 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            className="portfolio-report-menu-item"
            disabled={busy}
            onClick={() => void handleDownload()}
          >
            <Download size={16} aria-hidden="true" />
            Download AI report
          </button>
          <button
            type="button"
            role="menuitem"
            className="portfolio-report-menu-item"
            disabled={busy}
            onClick={() => void handleEmail()}
          >
            <Mail size={16} aria-hidden="true" />
            {busy ? "Preparing…" : "Email summary to me"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
