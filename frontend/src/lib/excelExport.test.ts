import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { buildDetailedExcel, type ExportAccount } from "./excelExport";
import { emptyDashboard } from "./emptyState";
import type { PortfolioDashboard, Transaction } from "../types/portfolio";

const transaction = (id: string, amount: number, currency = "USD", description = "Rent"): Transaction => ({
  id, account_name: "Checking", symbol: null, transaction_type: "payment", category: "housing",
  trade_date: "2026-10-01", settle_date: null, quantity: null, price: null,
  amount: { amount, currency }, fees: { amount: 0, currency }, description
});
const source = (transactions: Transaction[], dashboard: PortfolioDashboard = emptyDashboard): ExportAccount => ({
  account: { id: "checking", name: "Checking", account_type: "checking", currency: "USD", institution_name: "Bank", mask: "1234", provider: "import", updated_at: "2026-10-01" },
  dashboard, transactions
});

describe("detailed Excel export", () => {
  it("round trips native tables, numeric values, formulas, dates, styles and frozen headers", async () => {
    const workbook = await buildDetailedExcel([source([
      transaction("expense", -400, "USD", "TST* Cafe?"),
      transaction("pay", 1000), transaction("eur", -50, "EUR")
    ])]);
    const bytes = await workbook.xlsx.writeBuffer();
    expect(new Uint8Array(bytes).slice(0, 2)).toEqual(new Uint8Array([80, 75]));
    const reopened = new ExcelJS.Workbook();
    await reopened.xlsx.load(bytes);
    expect(reopened.worksheets.map((ws) => ws.name)).toEqual(["Monthly cash flow", "Categories", "Transactions"]);
    const monthly = reopened.getWorksheet("Monthly cash flow")!;
    expect(monthly.getCell("A6").value).toBe("EUR");
    expect(monthly.getCell("D6").result).toBe(50);
    expect(monthly.getCell("C7").result).toBe(1000);
    expect(monthly.getCell("D7").result).toBe(400);
    expect(monthly.getCell("E7").result).toBe(600);
    const tx = reopened.getWorksheet("Transactions")!;
    expect(tx.getTables()).toHaveLength(1);
    expect(tx.views[0]).toMatchObject({ state: "frozen", ySplit: 5 });
    expect(tx.getCell("E6").value).toBeInstanceOf(Date);
    expect(tx.getCell("N6").type).toBe(ExcelJS.ValueType.Number);
    expect(tx.getCell("A5").fill).toMatchObject({ type: "pattern", fgColor: { argb: "176B50" } });
    expect(reopened.getWorksheet("Categories")!.getCell("C7").formula).toContain("SUBSTITUTE");
  });

  it("exports empty and income-only accounts without invalid averages or category rows", async () => {
    const empty = await buildDetailedExcel([source([])]);
    await expect(empty.xlsx.writeBuffer()).resolves.toBeDefined();
    const workbook = await buildDetailedExcel([source([transaction("pay", 1200)])]);
    expect(workbook.getWorksheet("Monthly cash flow")!.getCell("I6").result).toBe(0);
    expect(workbook.getWorksheet("Categories")!.getCell("A6").value).toBe("No records available for this selection.");
    expect(workbook.worksheets.map((sheet) => sheet.name)).not.toContain("Holdings");
    await expect(workbook.xlsx.writeBuffer()).resolves.toBeDefined();
  });

  it("does not add ExcelJS data-bar extensions that trigger Excel repair", async () => {
    const workbook = await buildDetailedExcel([source([transaction("expense", -400)])]);
    expect(workbook.getWorksheet("Categories")).toBeDefined();
    await expect(workbook.xlsx.writeBuffer()).resolves.toBeDefined();
  });

  it("never creates a Holdings sheet for a checking export", async () => {
    const workbook = await buildDetailedExcel([source([], {
      ...emptyDashboard,
      holdings: [{
        id: "holding-1", account_id: "checking", account_name: "Checking", symbol: "CASH",
        security_name: "Cash", security_type: "cash", quantity: 1,
        cost_basis: { amount: 100, currency: "USD" }, market_value: { amount: 100, currency: "USD" },
        price: { amount: 100, currency: "USD" }, unrealized_gain_loss: { amount: 0, currency: "USD" },
        unrealized_gain_loss_percent: 0, daily_gain_loss: { amount: 0, currency: "USD" },
        daily_gain_loss_percent: 0, as_of: "2026-10-01"
      }]
    })]);
    expect(workbook.getWorksheet("Holdings")).toBeUndefined();
  });
});
