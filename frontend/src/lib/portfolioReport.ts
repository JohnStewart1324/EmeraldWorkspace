import { isDemoMode } from "./demoMode";
import { formatAccountLabel } from "./accounts";
import { categorySpending, resolvedCheckingCategory } from "./checkingActivity";
import { formatDate, formatMoney, formatPercent, formatQuantity } from "./format";
import type {
  Account,
  CheckingStatement,
  PortfolioAIAnalysis,
  PortfolioDashboard,
  Transaction
} from "../types/portfolio";

export const EMERALD_AI_DISCLOSURE = "Emerald AI provides general educational information based on the data you provide. It is not a registered investment adviser, broker-dealer, financial planner, tax adviser, or fiduciary. It does not provide personalized investment advice or recommendations to buy, sell, or hold securities. Information may be incomplete, delayed, or inaccurate. Consider your objectives, risk tolerance, fees, taxes, and current information, and consult a qualified financial professional before making investment decisions. Past performance does not guarantee future results.";

export type CheckingReportAccount = {
  account: Account;
  balance: number;
  currency: string;
  statements: CheckingStatement[];
  transactions: Transaction[];
};

export type PortfolioReport = {
  fileName: string;
  title: string;
  generatedAt: string;
  html: string;
  plainText: string;
  emailSubject: string;
  emailBody: string;
};

function aiSectionPlainText(analysis: PortfolioAIAnalysis): string {
  return [
    "Emerald AI insights",
    analysis.headline,
    analysis.summary,
    "What stands out:",
    ...analysis.highlights.map((item) => `• ${item}`),
    "Worth watching:",
    ...analysis.watchouts.map((item) => `• ${item}`),
    "Ideas to explore:",
    ...analysis.next_steps.map((item) => `• ${item}`),
    `Disclaimer: ${EMERALD_AI_DISCLOSURE}`,
    `AI data as of: ${analysis.data_as_of ?? "the latest available portfolio data"}`
  ].join("\n");
}

export function addAIAnalysisToReport(report: PortfolioReport, analysis: PortfolioAIAnalysis): PortfolioReport {
  const htmlSection = `
    <section class="ai-insights">
      <h2>Emerald AI insights</h2>
      <h3>${escapeHtml(analysis.headline)}</h3>
      <p>${escapeHtml(analysis.summary)}</p>
      <h3>What stands out</h3>
      <ul>${analysis.highlights.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
      <h3>Worth watching</h3>
      <ul>${analysis.watchouts.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
      <h3>Ideas to explore</h3>
      <ul>${analysis.next_steps.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
      <p class="meta"><strong>Educational information only — not investment advice.</strong> ${escapeHtml(EMERALD_AI_DISCLOSURE)} AI data as of ${escapeHtml(analysis.data_as_of ?? "the latest available portfolio data")}.</p>
    </section>`;
  const marker = "</div>\n</body>";
  const html = report.html.includes(marker)
    ? report.html.replace(marker, `${htmlSection}\n  </div>\n</body>`)
    : `${report.html}\n${htmlSection}`;
  const plainText = `${report.plainText}\n\n${aiSectionPlainText(analysis)}`;
  return {
    ...report,
    html,
    plainText,
    emailSubject: `Emerald AI report — ${report.title.replace(/^Emerald portfolio breakdown — /, "")}`,
    emailBody: truncateForMailto(plainText)
  };
}

export type ReportSummaryEmail = { subject: string; html: string; text: string };

const APP_URL = "https://www.emeraldworkspace.com";

/**
 * The emailed report is a summary on purpose: totals only, with no account
 * names or numbers, holdings, transactions, or AI commentary. Email is stored
 * unencrypted by mail providers and can be forwarded or compromised, so the
 * full breakdown stays in the app (Download report).
 */
export function buildReportSummaryEmail(
  dashboard: PortfolioDashboard,
  options: { checkingAccounts?: { balance: number; currency: string }[]; now?: Date } = {}
): ReportSummaryEmail {
  const now = options.now ?? new Date();
  const checkingAccounts = options.checkingAccounts ?? [];
  const currency = dashboard.total_market_value.currency;
  const checkingTotal = checkingAccounts.reduce((sum, item) => sum + item.balance, 0);
  const rows: [string, string][] = [
    ["Total", formatMoney(dashboard.total_market_value.amount + checkingTotal, currency)],
    ...(dashboard.total_market_value.amount !== 0 || !checkingAccounts.length
      ? [["Investments", formatMoney(dashboard.total_market_value)] as [string, string]]
      : []),
    ...(checkingAccounts.length ? [["Checking", formatMoney(checkingTotal, currency)] as [string, string]] : []),
    ["Today", `${formatMoney(dashboard.total_daily_gain_loss)} (${formatPercent(dashboard.total_daily_gain_loss_percent)})`],
    ["Unrealized gain/loss", `${formatMoney(dashboard.total_unrealized_gain_loss)} (${formatPercent(dashboard.total_unrealized_gain_loss_percent)})`]
  ];
  const dateLabel = now.toLocaleDateString("en-US", { dateStyle: "medium" });
  const asOf = formatDate(dashboard.last_updated_at);
  const privacyNote = "For your privacy, this email includes totals only. Sign in to Emerald to see accounts, holdings, activity, and Emerald AI insights, or to download the full report.";
  const tableRows = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:8px 0;color:#55635b;border-bottom:1px solid #e4ebe7">${escapeHtml(label)}</td><td align="right" style="padding:8px 0;font-weight:600;border-bottom:1px solid #e4ebe7">${escapeHtml(value)}</td></tr>`
    )
    .join("");
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#17241d;max-width:480px;margin:0 auto">
<div style="background:#13734e;color:#ffffff;padding:16px 24px;font-size:18px;font-weight:600">Emerald Workspace</div>
<div style="padding:24px;background:#ffffff">
<h1 style="margin:0 0 4px;font-size:20px">Your portfolio summary</h1>
<p style="margin:0 0 16px;color:#55635b;font-size:14px">${escapeHtml(dateLabel)} · data as of ${escapeHtml(asOf)}</p>
<table width="100%" style="border-collapse:collapse;font-size:15px"><tbody>${tableRows}</tbody></table>
<p style="margin:20px 0 0;font-size:14px;line-height:1.5;color:#55635b">${escapeHtml(privacyNote)}</p>
<p style="margin:16px 0 0"><a href="${APP_URL}" style="color:#13734e;font-weight:600">Open Emerald</a></p>
</div>
<p style="padding:12px 24px;font-size:12px;color:#7a877f">You asked for this summary from Emerald Workspace. Educational information only, not investment advice.</p>
</div>`;
  const text = [
    `Your portfolio summary — ${dateLabel} (data as of ${asOf})`,
    "",
    ...rows.map(([label, value]) => `${label}: ${value}`),
    "",
    privacyNote,
    `Open Emerald: ${APP_URL}`,
    "",
    "You asked for this summary from Emerald Workspace. Educational information only, not investment advice."
  ].join("\n");
  return { subject: `Your Emerald portfolio summary — ${dateLabel}`, html, text };
}

const CATEGORY_LABELS: Record<string, string> = {
  groceries: "Groceries",
  gas: "Gas",
  eating_out: "Food & drink",
  retail: "Shopping",
  travel: "Travel",
  bills_utilities: "Bills & utilities",
  housing: "Housing",
  healthcare: "Health & wellness",
  entertainment: "Entertainment",
  fitness: "Fitness",
  automotive: "Automotive",
  transfer: "Transfers",
  zelle: "Zelle",
  cash_withdrawal: "Cash withdrawal",
  taxes: "Taxes",
  income: "Income",
  refund: "Refund",
  credit: "Credit",
  other: "Personal"
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stampFileName(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `emerald-portfolio-${y}${m}${d}.html`;
}

function categoryLabel(category: string) {
  return CATEGORY_LABELS[category] ?? category.replace(/_/g, " ");
}

/** Cap mailto bodies so common clients still open reliably. */
export function truncateForMailto(body: string, maxLength = 1600): string {
  if (body.length <= maxLength) return body;
  const hint = "\n\n… Full report available via Download in Emerald.";
  return `${body.slice(0, Math.max(0, maxLength - hint.length)).trimEnd()}${hint}`.slice(0, maxLength);
}

export function buildPortfolioReport(
  dashboard: PortfolioDashboard,
  options: {
    accountLabel?: string | null;
    now?: Date;
    checkingAccounts?: CheckingReportAccount[];
    /** Matches the app: emerald on white, or emerald on near-black. */
    theme?: ReportTheme;
  } = {}
): PortfolioReport {
  const now = options.now ?? new Date();
  const checkingAccounts = options.checkingAccounts ?? [];
  const hasInvestments =
    dashboard.holdings.length > 0 ||
    dashboard.total_market_value.amount !== 0 ||
    dashboard.accounts.some((account) => account.account_type !== "checking");
  const scopeParts = [
    options.accountLabel?.trim() || (hasInvestments ? "Investments" : null),
    checkingAccounts.length
      ? checkingAccounts.length === 1
        ? formatAccountLabel(checkingAccounts[0].account)
        : "Checking"
      : null
  ].filter(Boolean);
  // A checking account can arrive both as the selected account and as the
  // checking section; name it once.
  const scope = [...new Set(scopeParts)].join(" + ") || "Your accounts";
  const generatedAt = now.toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short"
  });
  const title = `Emerald portfolio breakdown — ${scope}`;

  const holdings = [...dashboard.holdings].sort(
    (left, right) => right.market_value.amount - left.market_value.amount
  );
  const holdingsByAccount = new Map<string, typeof holdings>();
  for (const holding of holdings) {
    const key = holding.account_name || "Account";
    const bucket = holdingsByAccount.get(key) ?? [];
    bucket.push(holding);
    holdingsByAccount.set(key, bucket);
  }
  const holdingGroups = [...holdingsByAccount.entries()].sort(([left], [right]) =>
    left.localeCompare(right)
  );
  const allocation = [...dashboard.allocation].sort(
    (left, right) => right.percent - left.percent
  );
  const checkingTotal = checkingAccounts.reduce((sum, item) => sum + item.balance, 0);
  const checkingCurrency = checkingAccounts[0]?.currency ?? dashboard.total_market_value.currency;
  const combinedTotal = dashboard.total_market_value.amount + checkingTotal;

  const summaryLines = [
    `Combined total: ${formatMoney(combinedTotal, checkingCurrency)}`,
    `Investments: ${formatMoney(dashboard.total_market_value)}`,
    ...(checkingAccounts.length
      ? [`Checking: ${formatMoney(checkingTotal, checkingCurrency)}`]
      : []),
    `Cost basis: ${formatMoney(dashboard.total_cost_basis)}`,
    `Unrealized P/L: ${formatMoney(dashboard.total_unrealized_gain_loss)} (${formatPercent(dashboard.total_unrealized_gain_loss_percent)})`,
    `Daily P/L: ${formatMoney(dashboard.total_daily_gain_loss)} (${formatPercent(dashboard.total_daily_gain_loss_percent)})`,
    `Brokerage cash: ${formatMoney(dashboard.cash_value)}`,
    `As of: ${formatDate(dashboard.last_updated_at)}`
  ];

  const holdingLines = holdingGroups.flatMap(([accountName, accountHoldings]) => [
    accountName,
    ...accountHoldings.map(
      (holding) =>
        `  • ${holding.symbol || "—"} | ${holding.security_name} | qty ${formatQuantity(holding.quantity)} | ${formatMoney(holding.market_value)} | P/L ${formatMoney(holding.unrealized_gain_loss)} (${formatPercent(holding.unrealized_gain_loss_percent)})`
    )
  ]);

  const allocationLines = allocation.map(
    (slice) => `${slice.label}: ${formatMoney(slice.value)} (${slice.percent.toFixed(1)}%)`
  );

  const checkingPlainSections = checkingAccounts.map((item) => {
    const label = formatAccountLabel(item.account);
    const statements = [...item.statements].sort((left, right) =>
      right.period_end.localeCompare(left.period_end)
    );
    const allSpending = categorySpending(item.transactions);
    const spendingTotal = allSpending.reduce((sum, entry) => sum + entry.amount, 0);
    const spending = allSpending.slice(0, 8);
    const recent = [...item.transactions]
      .sort((left, right) => right.trade_date.localeCompare(left.trade_date))
      .slice(0, 12);

    return [
      label,
      `• Balance: ${formatMoney(item.balance, item.currency)}`,
      ...(statements.length
        ? [
            "• Statements:",
            ...statements.slice(0, 6).map(
              (statement) =>
                `  - ${formatDate(statement.period_start)} – ${formatDate(statement.period_end)} | start ${formatMoney(statement.beginning_balance, item.currency)} → end ${formatMoney(statement.ending_balance, item.currency)} | net spending ${formatMoney(statement.net_spending, item.currency)}`
            )
          ]
        : ["• Statements: none imported yet"]),
      ...(spending.length
        ? [
            "• Spending by category:",
            ...spending.map((entry) => {
              const share = spendingTotal > 0 ? (entry.amount / spendingTotal) * 100 : 0;
              return `  - ${categoryLabel(entry.category)}: ${formatMoney(entry.amount, item.currency)} (${share.toFixed(1)}%)`;
            })
          ]
        : []),
      ...(recent.length
        ? [
            "• Recent activity:",
            ...recent.map(
              (transaction) =>
                `  - ${formatDate(transaction.trade_date)} | ${transaction.description || transaction.transaction_type} | ${formatMoney(transaction.amount)}`
            )
          ]
        : ["• Recent activity: none"])
    ].join("\n");
  });

  const plainText = [
    title,
    `Generated: ${generatedAt}`,
    "",
    "Summary",
    ...summaryLines.map((line) => `• ${line}`),
    "",
    "Allocation",
    ...(allocationLines.length ? allocationLines.map((line) => `• ${line}`) : ["• No allocation data"]),
    "",
    "Holdings by account",
    ...(holdingLines.length ? holdingLines : ["• No holdings"]),
    ...(checkingPlainSections.length
      ? ["", "Checking accounts", ...checkingPlainSections]
      : ["", "Checking accounts", "• No checking accounts imported"])
  ].join("\n");

  const holdingsHtml = holdingGroups.length
    ? holdingGroups
        .map(([accountName, accountHoldings]) => {
          const accountTotal = accountHoldings.reduce(
            (sum, holding) => sum + holding.market_value.amount,
            0
          );
          const currency = accountHoldings[0]?.market_value.currency ?? "USD";
          const rows = accountHoldings
            .map(
              (holding) => `<tr>
  <td>${escapeHtml(holding.symbol || "—")}</td>
  <td>${escapeHtml(holding.security_name)}</td>
  <td class="num">${escapeHtml(formatQuantity(holding.quantity))}</td>
  <td class="num">${escapeHtml(formatMoney(holding.price))}</td>
  <td class="num">${escapeHtml(formatMoney(holding.market_value))}</td>
  <td class="num">${escapeHtml(formatMoney(holding.unrealized_gain_loss))}</td>
  <td class="num">${escapeHtml(formatPercent(holding.unrealized_gain_loss_percent))}</td>
</tr>`
            )
            .join("\n");
          return `
    <h3>${escapeHtml(accountName)}</h3>
    <p class="meta" style="margin:.25rem 0 .75rem">Account value ${escapeHtml(formatMoney(accountTotal, currency))} · ${accountHoldings.length} holding${accountHoldings.length === 1 ? "" : "s"}</p>
    <table>
      <thead>
        <tr>
          <th>Symbol</th><th>Name</th>
          <th class="num">Qty</th><th class="num">Price</th><th class="num">Value</th>
          <th class="num">P/L</th><th class="num">P/L %</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>`;
        })
        .join("\n")
    : `<table><tbody><tr><td colspan="7">No holdings</td></tr></tbody></table>`;

  const allocationRows = allocation
    .map(
      (slice) => `<tr>
  <td>${escapeHtml(slice.label)}</td>
  <td class="num">${escapeHtml(formatMoney(slice.value))}</td>
  <td class="num">${slice.percent.toFixed(1)}%</td>
</tr>`
    )
    .join("\n");

  const checkingHtml = checkingAccounts
    .map((item) => {
      const label = formatAccountLabel(item.account);
      const statements = [...item.statements].sort((left, right) =>
        right.period_end.localeCompare(left.period_end)
      );
      const allSpending = categorySpending(item.transactions);
      const spendingTotal = allSpending.reduce((sum, entry) => sum + entry.amount, 0);
      const spending = allSpending.slice(0, 10);
      const recent = [...item.transactions]
        .sort((left, right) => right.trade_date.localeCompare(left.trade_date))
        .slice(0, 20);

      const statementRows = statements
        .map(
          (statement) => `<tr>
  <td>${escapeHtml(formatDate(statement.period_start))} – ${escapeHtml(formatDate(statement.period_end))}</td>
  <td>${escapeHtml(statement.source_file_name)}</td>
  <td class="num">${escapeHtml(formatMoney(statement.beginning_balance, item.currency))}</td>
  <td class="num">${escapeHtml(formatMoney(statement.ending_balance, item.currency))}</td>
  <td class="num">${escapeHtml(formatMoney(statement.net_spending, item.currency))}</td>
  <td class="num">${statement.transaction_count}</td>
</tr>`
        )
        .join("\n");

      const spendingRows = spending
        .map((entry) => {
          const share = spendingTotal > 0 ? (entry.amount / spendingTotal) * 100 : 0;
          return `<tr>
  <td>${escapeHtml(categoryLabel(entry.category))}</td>
  <td class="num">${escapeHtml(formatMoney(entry.amount, item.currency))}</td>
  <td class="num">${share.toFixed(1)}%</td>
</tr>`;
        })
        .join("\n");

      const activityRows = recent
        .map(
          (transaction) => `<tr>
  <td>${escapeHtml(formatDate(transaction.trade_date))}</td>
  <td>${escapeHtml(transaction.description || transaction.transaction_type)}</td>
  <td>${escapeHtml(categoryLabel(resolvedCheckingCategory(transaction)))}</td>
  <td class="num">${escapeHtml(formatMoney(transaction.amount))}</td>
</tr>`
        )
        .join("\n");

      return `
    <h2>Checking — ${escapeHtml(label)}</h2>
    <section class="cards">
      <div class="card"><span>Current balance</span><strong>${escapeHtml(formatMoney(item.balance, item.currency))}</strong></div>
      <div class="card"><span>Statements</span><strong>${statements.length}</strong></div>
      <div class="card"><span>Tracked activity</span><strong>${item.transactions.length}</strong></div>
    </section>
    <h3>Statements</h3>
    <table>
      <thead>
        <tr>
          <th>Period</th><th>Source</th>
          <th class="num">Beginning</th><th class="num">Ending</th>
          <th class="num">Net spending</th><th class="num">Txns</th>
        </tr>
      </thead>
      <tbody>
        ${statementRows || `<tr><td colspan="6">No checking statements imported</td></tr>`}
      </tbody>
    </table>
    <h3>Spending by category</h3>
    <table>
      <thead><tr><th>Category</th><th class="num">Amount</th><th class="num">% of spending</th></tr></thead>
      <tbody>
        ${spendingRows || `<tr><td colspan="3">No spending activity in the current data</td></tr>`}
      </tbody>
    </table>
    <h3>Recent activity</h3>
    <table>
      <thead><tr><th>Date</th><th>Description</th><th>Category</th><th class="num">Amount</th></tr></thead>
      <tbody>
        ${activityRows || `<tr><td colspan="4">No recent checking activity</td></tr>`}
      </tbody>
    </table>`;
    })
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    ${reportThemeCss(options.theme ?? "light")}
    body { margin: 0; font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--text); background: var(--page); line-height: 1.5; }
    .page { max-width: 960px; margin: 0 auto; padding: 2rem 1.25rem 3rem; }
    header { border-bottom: 1px solid var(--border); padding-bottom: 1rem; margin-bottom: 1.5rem; }
    .brand { display: inline-flex; align-items: center; gap: .45rem; letter-spacing: .18em; text-transform: uppercase; font-size: 12px; font-weight: 700; color: var(--accent); }
    .brand::before { content: ""; width: .55rem; height: .55rem; border-radius: 2px; background: var(--accent); transform: rotate(45deg); }
    h1, h2 { font-family: "Cormorant Garamond", Georgia, "Times New Roman", serif; color: var(--heading); }
    h1 { font-size: 2rem; line-height: 1.15; margin: .4rem 0 .3rem; }
    h2 { font-size: 1.35rem; margin: 1.9rem 0 .75rem; }
    h3 { font-size: 1rem; margin: 1.25rem 0 .55rem; color: var(--subheading); }
    .meta { color: var(--muted); font-size: .92rem; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: .75rem; margin: 1.25rem 0 1.75rem; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: .85rem 1rem; box-shadow: var(--shadow); }
    .card span { display: block; font-size: .7rem; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
    .card strong { display: block; margin-top: .35rem; font-size: 1.1rem; color: var(--heading); font-variant-numeric: tabular-nums; }
    table { width: 100%; border-collapse: separate; border-spacing: 0; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; margin-bottom: .35rem; }
    th, td { padding: .55rem .7rem; border-bottom: 1px solid var(--rule); text-align: left; font-size: .9rem; }
    th { background: var(--table-head); color: var(--subheading); font-size: .7rem; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
    tr:last-child td { border-bottom: 0; }
    .ai-insights { margin-top: 2rem; border: 1px solid var(--border); border-left: 4px solid var(--accent); border-radius: 10px; padding: .25rem 1.25rem 1rem; background: var(--surface); }
    .ai-insights li { margin: .3rem 0; }
    a { color: var(--accent); }
    footer { margin-top: 2rem; color: var(--muted); font-size: .85rem; }
    @media print {
      ${reportThemeCss("light")}
      body { background: white; } .page { padding: 0; } .card, table { box-shadow: none; }
    }
  </style>
</head>
<body>
  <div class="page">
    <header>
      <div class="brand">Emerald</div>
      <h1>${escapeHtml(title)}</h1>
      <p class="meta">Generated ${escapeHtml(generatedAt)} · Scope: ${escapeHtml(scope)}</p>
    </header>
    <section class="cards">
      <div class="card"><span>Combined total</span><strong>${escapeHtml(formatMoney(combinedTotal, checkingCurrency))}</strong></div>
      <div class="card"><span>Investments</span><strong>${escapeHtml(formatMoney(dashboard.total_market_value))}</strong></div>
      <div class="card"><span>Checking</span><strong>${escapeHtml(formatMoney(checkingTotal, checkingCurrency))}</strong></div>
      <div class="card"><span>Unrealized P/L</span><strong>${escapeHtml(formatMoney(dashboard.total_unrealized_gain_loss))} (${escapeHtml(formatPercent(dashboard.total_unrealized_gain_loss_percent))})</strong></div>
      <div class="card"><span>Daily P/L</span><strong>${escapeHtml(formatMoney(dashboard.total_daily_gain_loss))} (${escapeHtml(formatPercent(dashboard.total_daily_gain_loss_percent))})</strong></div>
      <div class="card"><span>As of</span><strong>${escapeHtml(formatDate(dashboard.last_updated_at))}</strong></div>
    </section>
    <h2>Investment allocation</h2>
    <table>
      <thead><tr><th>Category</th><th class="num">Value</th><th class="num">Share</th></tr></thead>
      <tbody>
        ${allocationRows || `<tr><td colspan="3">No allocation data</td></tr>`}
      </tbody>
    </table>
    <h2>Holdings by account</h2>
    ${holdingsHtml}
    ${
      checkingHtml ||
      `<h2>Checking</h2><table><tbody><tr><td>No checking accounts imported</td></tr></tbody></table>`
    }
    <footer>Prepared by Emerald from your imported statements and account data. For your eyes only.</footer>
  </div>
</body>
</html>`;

  return {
    fileName: stampFileName(now),
    title,
    generatedAt,
    html,
    plainText,
    emailSubject: title,
    emailBody: truncateForMailto(plainText)
  };
}

export type ReportTheme = "light" | "dark";

// The app's emerald palettes: white surfaces in light mode, deep green-black in dark.
const REPORT_THEMES: Record<ReportTheme, string> = {
  light: "color-scheme: light; --page: #f3f8f5; --surface: #ffffff; --table-head: #e6f3ec; --border: #c5ded0; --rule: #e3efe8; --text: #173326; --heading: #0d3b28; --subheading: #2f6f52; --muted: #4c7563; --accent: #13734e; --shadow: 0 1px 2px #164b3214;",
  dark: "color-scheme: dark; --page: #08130e; --surface: #0f2219; --table-head: #143024; --border: #24473a; --rule: #1b3a2d; --text: #dcefe4; --heading: #effaf4; --subheading: #9fd3b6; --muted: #93b8a5; --accent: #5fd39a; --shadow: 0 1px 2px #0006;"
};

function reportThemeCss(theme: ReportTheme) {
  return `:root { ${REPORT_THEMES[theme]} }`;
}

/** The theme the person is using in the app right now. */
export function currentReportTheme(): ReportTheme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function downloadTextFile(fileName: string, contents: string, mimeType: string) {
  if (isDemoMode()) return; // Downloads are switched off in the public demo.
  const blob = new Blob([contents], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

