import { describe, expect, it } from "vitest";
import { buildPortfolioReport, buildReportSummaryEmail, truncateForMailto } from "./portfolioReport";
import type { Account, PortfolioDashboard } from "../types/portfolio";
import { formatAccountLabel } from "./accounts";

const money = (amount: number) => ({ amount, currency: "USD" });

const sampleDashboard: PortfolioDashboard = {
  total_market_value: money(12500),
  total_cost_basis: money(10000),
  total_unrealized_gain_loss: money(2500),
  total_unrealized_gain_loss_percent: 25,
  total_daily_gain_loss: money(40),
  total_daily_gain_loss_percent: 0.32,
  cash_value: money(500),
  holdings: [
    {
      id: "1",
      account_id: "a1",
      account_name: "Brokerage",
      symbol: "VTI",
      security_name: "Vanguard Total Stock <Market>",
      security_type: "etf",
      quantity: 10,
      cost_basis: money(2000),
      market_value: money(2500),
      price: money(250),
      unrealized_gain_loss: money(500),
      unrealized_gain_loss_percent: 25,
      daily_gain_loss: money(10),
      daily_gain_loss_percent: 0.4,
      as_of: "2026-10-18"
    }
  ],
  allocation: [{ label: "Equities", value: money(12000), percent: 96 }],
  performance: [],
  account_daily_gains: [],
  last_updated_at: "2026-10-18T12:00:00Z",
  data_source: "import",
  accounts: []
};

const checkingAccount: Account = {
  id: "chk-1",
  name: "Chase Checking",
  account_type: "checking",
  institution_name: "Chase",
  currency: "USD",
  provider: "chase_csv",
  mask: "1234",
  updated_at: "2026-10-18T12:00:00Z"
};

describe("portfolioReport", () => {
  it("builds an HTML and email-ready breakdown from the current dashboard", () => {
    const report = buildPortfolioReport(sampleDashboard, {
      accountLabel: "Brokerage",
      now: new Date("2026-10-19T12:00:00")
    });

    expect(report.fileName).toBe("emerald-portfolio-20261019.html");
    expect(report.html).toContain("Emerald portfolio breakdown");
    expect(report.html).toContain("Vanguard Total Stock &lt;Market&gt;");
    expect(report.html).toContain("VTI");
    expect(report.html).toContain("Equities");
    expect(report.html).toContain("Holdings by account");
    expect(report.html).toContain("<h3>Brokerage</h3>");
    expect(report.plainText).toContain("Combined total:");
    expect(report.plainText).toContain("Holdings by account");
    expect(report.emailSubject).toContain("Brokerage");
    expect(report.emailBody.length).toBeLessThanOrEqual(1600);
  });

  it("separates holdings into per-account sections", () => {
    const report = buildPortfolioReport(
      {
        ...sampleDashboard,
        holdings: [
          ...sampleDashboard.holdings,
          {
            ...sampleDashboard.holdings[0],
            id: "2",
            account_id: "a2",
            account_name: "Roth IRA",
            symbol: "VXUS",
            security_name: "Vanguard Total International"
          }
        ]
      },
      { now: new Date("2026-10-19T12:00:00") }
    );
    expect(report.html).toContain("<h3>Brokerage</h3>");
    expect(report.html).toContain("<h3>Roth IRA</h3>");
    expect(report.plainText).toContain("Roth IRA");
  });

  it("includes checking balances, statements, spending, and recent activity", () => {
    const report = buildPortfolioReport(sampleDashboard, {
      accountLabel: "Investments",
      now: new Date("2026-10-19T12:00:00"),
      checkingAccounts: [
        {
          account: checkingAccount,
          balance: 2345.67,
          currency: "USD",
          statements: [
            {
              id: "s1",
              account_id: "chk-1",
              source_file_name: "chase-sep.csv",
              period_start: "2026-09-01",
              period_end: "2026-09-30",
              beginning_balance: 2000,
              ending_balance: 2345.67,
              transaction_count: 2,
              transaction_net: 345.67,
              balance_change: 345.67,
              net_spending: 120.5,
              reconciled: true
            }
          ],
          transactions: [
            {
              id: "t1",
              account_name: "Chase Checking",
              symbol: null,
              transaction_type: "debit",
              category: "groceries",
              trade_date: "2026-09-12",
              settle_date: null,
              quantity: null,
              price: null,
              amount: money(-54.2),
              fees: money(0),
              description: "Whole Foods"
            }
          ]
        }
      ]
    });

    expect(report.html).toContain("Checking — Chase Checking ...1234");
    expect(report.html).toContain("$2,345.67");
    expect(report.html).toContain("chase-sep.csv");
    expect(report.html).toContain("Groceries");
    expect(report.html).toContain("% of spending");
    expect(report.html).toContain("100.0%");
    expect(report.html).not.toContain(">Count<");
    expect(report.html).toContain("Whole Foods");
    expect(report.plainText).toContain("Checking:");
    expect(report.plainText).toContain("Spending by category:");
    expect(report.plainText).toContain("100.0%");
    expect(report.emailSubject).toContain("Checking");
  });

  it("truncates long mailto bodies with a download hint", () => {
    const body = "x".repeat(2000);
    const truncated = truncateForMailto(body, 100);
    expect(truncated.length).toBeLessThanOrEqual(100);
    expect(truncated).toContain("Download in Emerald");
  });

  it("uses the app's light or dark emerald theme", () => {
    const light = buildPortfolioReport(sampleDashboard, { theme: "light" }).html;
    const dark = buildPortfolioReport(sampleDashboard, { theme: "dark" }).html;
    expect(light).toContain("color-scheme: light; --page: #f3f8f5");
    expect(dark).toContain("color-scheme: dark; --page: #08130e");
    // Printing always uses the light theme.
    expect(dark).toMatch(/@media print \{\s*:root \{ color-scheme: light;/);
    expect(buildPortfolioReport(sampleDashboard).html).toContain("color-scheme: light;");
  });

  it("names a checking account once when it is both the selection and the checking section", () => {
    const report = buildPortfolioReport(sampleDashboard, {
      accountLabel: formatAccountLabel(checkingAccount),
      checkingAccounts: [{ account: checkingAccount, balance: 1200, currency: "USD", transactions: [], statements: [] }]
    });
    expect(report.title.split(formatAccountLabel(checkingAccount)).length - 1).toBe(1);
  });
});

describe("buildReportSummaryEmail", () => {
  const now = new Date("2026-11-28T12:00:00Z");

  it("includes totals only, never accounts, holdings or activity", () => {
    const email = buildReportSummaryEmail(sampleDashboard, { now });
    for (const body of [email.html, email.text]) {
      expect(body).toContain("$12,500.00");
      expect(body).toContain("$2,500.00");
      expect(body).not.toContain("VTI");
      expect(body).not.toContain("Vanguard");
      expect(body).not.toContain("Brokerage");
      expect(body).not.toContain("Equities");
      expect(body).toContain("totals only");
    }
    expect(email.subject).toContain("portfolio summary");
  });

  it("adds checking balances to the total without naming the account", () => {
    const email = buildReportSummaryEmail(sampleDashboard, { now, checkingAccounts: [{ balance: 1000, currency: "USD" }] });
    expect(email.text).toContain("Total: $13,500.00");
    expect(email.text).toContain("Checking: $1,000.00");
  });

  it("skips a zero investments row for a checking-only summary", () => {
    const checkingOnly = { ...sampleDashboard, total_market_value: money(0) };
    const email = buildReportSummaryEmail(checkingOnly, { now, checkingAccounts: [{ balance: 800, currency: "USD" }] });
    expect(email.text).not.toContain("Investments:");
    expect(email.text).toContain("Total: $800.00");
  });
});
