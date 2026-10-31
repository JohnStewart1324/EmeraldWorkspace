import ExcelJS from "exceljs";
import { formatAccountLabel } from "./accounts";
import { resolvedCheckingCategory } from "./checkingActivity";
import type { Account, PortfolioDashboard, Transaction } from "../types/portfolio";

export type ExportAccount = { account: Account; dashboard: PortfolioDashboard; transactions: Transaction[] };
const money = '#,##0.00;[Red](#,##0.00);"—"';
const percent = '0.0%;[Red](0.0%);"—"';
const green = "176B50";
const label = (value: string) => ({ eating_out: "Food & drink", other: "Personal", retail: "Shopping", transfer: "Transfers" }[value] ?? value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()));
const dateValue = (value: string | null) => value ? new Date(`${value.slice(0, 10)}T00:00:00Z`) : null;
const sum = (items: Transaction[], fn: (t: Transaction) => number) => items.reduce((total, t) => total + fn(t), 0);
const incoming = (t: Transaction) => Math.max(t.amount.amount, 0);
const outgoing = (t: Transaction) => Math.max(-t.amount.amount, 0);

/** Creates a fully styled, native XLSX. Monetary analysis never combines currencies. */
export async function buildDetailedExcel(slices: ExportAccount[], now = new Date()) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Emerald";
  workbook.created = now;
  workbook.calcProperties.fullCalcOnLoad = true;
  const rows = slices.flatMap((slice) => slice.transactions.map((transaction) => ({
    ...slice, transaction,
    category: slice.account.account_type === "checking" ? resolvedCheckingCategory(transaction) : transaction.category ?? "uncategorized"
  }))).sort((a, b) => b.transaction.trade_date.localeCompare(a.transaction.trade_date) || a.account.id.localeCompare(b.account.id) || a.transaction.id.localeCompare(b.transaction.id));
  const scope = slices.length === 1 ? formatAccountLabel(slices[0].account) : `${slices.length} accounts`;
  const dates = rows.map((r) => r.transaction.trade_date).sort();
  const period = dates.length ? `${dates[0]} to ${dates[dates.length - 1]}` : "No transaction history available";

  function sheet(name: string, subtitle: string, headers: string[], data: ExcelJS.CellValue[][], widths: number[], numeric: number[] = [], percentages: number[] = [], dateColumns: number[] = []) {
    const ws = workbook.addWorksheet(name, { properties: { tabColor: { argb: green } }, views: [{ state: "frozen", ySplit: 5, showGridLines: false }] });
    ws.columns = widths.map((width) => ({ width }));
    ws.mergeCells(1, 1, 1, headers.length);
    ws.getCell("A1").value = `EMERALD  |  ${name}`;
    ws.getCell("A1").font = { name: "Calibri", size: 22, bold: true, color: { argb: "FFFFFF" } };
    ws.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "103C30" } };
    ws.getRow(1).height = 42;
    for (const [index, text] of [subtitle, `${scope} · Exported ${now.toISOString().slice(0, 10)} · Transactions: ${period}`].entries()) {
      ws.mergeCells(index + 2, 1, index + 2, headers.length);
      ws.getCell(index + 2, 1).value = text;
      ws.getCell(index + 2, 1).font = { name: "Calibri", size: 11, color: { argb: "526B60" } };
      ws.getCell(index + 2, 1).alignment = { wrapText: true, vertical: "middle" };
      ws.getRow(index + 2).height = 34;
    }
    if (data.length) {
      ws.addTable({ name: name.replace(/[^a-zA-Z]/g, "") + "Data", ref: "A5", headerRow: true,
        style: { theme: "TableStyleMedium4", showRowStripes: true },
        columns: headers.map((name) => ({ name, filterButton: true })), rows: data });
    } else {
      ws.getRow(5).values = headers;
      ws.getCell("A6").value = "No records available for this selection.";
    }
    ws.getRow(5).height = 34;
    ws.getRow(5).eachCell((cell) => {
      cell.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: green } };
      cell.alignment = { wrapText: true, vertical: "middle" };
    });
    for (let row = 6; row <= 5 + data.length; row++) {
      const lines = Math.max(1, ...data[row - 6].map((value, column) => typeof value === "string" ? Math.ceil(value.length / Math.max(10, widths[column] * 0.85)) : 1));
      ws.getRow(row).height = Math.max(32, Math.min(180, lines * 15 + 6));
      ws.getRow(row).eachCell((cell) => {
        cell.font = { name: "Calibri", size: 11, color: { argb: "203D32" } };
        cell.alignment = { vertical: "middle", wrapText: true };
      });
    }
    numeric.forEach((col) => { ws.getColumn(col).numFmt = money; });
    percentages.forEach((col) => { ws.getColumn(col).numFmt = percent; });
    dateColumns.forEach((col) => { ws.getColumn(col).numFmt = "mmm d, yyyy"; });
    numeric.forEach((col) => {
      if (!data.length) return;
      const letter = ws.getColumn(col).letter;
      ws.addConditionalFormatting({ ref: `${letter}6:${letter}${5 + data.length}`, rules: [{ type: "cellIs", operator: "lessThan", formulae: [0], priority: 1, style: { font: { color: { argb: "BA3543" } } } }] });
    });
    ws.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "1:5" };
    ws.headerFooter.oddFooter = "Emerald | &A&RPage &P of &N";
    return ws;
  }

  // These helpers reference the visible transaction data, with saved values for readers that do not recalculate.
  const end = Math.max(6, rows.length + 5);
  const range = (column: string) => `'Transactions'!$${column}$6:$${column}$${end}`;
  const calculated = (formula: string, result: number): ExcelJS.CellValue => ({ formula, result });
  const totals = (items: typeof rows) => ({ inflow: sum(items.map((r) => r.transaction), incoming), outflow: sum(items.map((r) => r.transaction), outgoing) });
  const currencies = [...new Set(rows.map((r) => r.transaction.amount.currency))].sort();
  const currencyOutflow = new Map(currencies.map((currency) => [currency, totals(rows.filter((r) => r.transaction.amount.currency === currency)).outflow]));
  const monthlyGroups = new Map<string, typeof rows>();
  rows.forEach((r) => { const key = `${r.transaction.amount.currency}|${r.transaction.trade_date.slice(0, 7)}`; const bucket = monthlyGroups.get(key) ?? []; bucket.push(r); monthlyGroups.set(key, bucket); });
  sheet("Monthly cash flow", "Calendar months in chronological order. Incomplete source months are not adjusted or forecast.",
    ["Currency", "Month", "Incoming", "Outgoing", "Net cash flow", "Items", "Incoming items", "Outgoing items", "Average outgoing"],
    [...monthlyGroups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, items], index) => {
      const [currency, month] = key.split("|"); const { inflow, outflow } = totals(items); const r = index + 6;
      const outCount = items.filter((i) => i.transaction.amount.amount < 0).length;
      return [currency, month, calculated(`SUMIFS(${range("L")},${range("D")},A${r},${range("G")},B${r})`, inflow),
        calculated(`SUMIFS(${range("M")},${range("D")},A${r},${range("G")},B${r})`, outflow), calculated(`C${r}-D${r}`, inflow - outflow), items.length,
        items.filter((i) => i.transaction.amount.amount > 0).length, outCount, calculated(`IF(H${r}=0,0,D${r}/H${r})`, outCount ? outflow / outCount : 0)];
    }), [16, 18, 22, 22, 22, 14, 18, 18, 22], [3, 4, 5, 9]);

  function spendingSheet(name: string, groupName: string, groupColumn: string, keyOf: (r: typeof rows[number]) => string) {
    const groups = new Map<string, typeof rows>();
    rows.filter((r) => r.transaction.amount.amount < 0).forEach((r) => {
      const key = JSON.stringify([r.transaction.amount.currency, keyOf(r)]);
      const bucket = groups.get(key) ?? []; bucket.push(r); groups.set(key, bucket);
    });
    const sorted = [...groups.entries()].sort(([a, aa], [b, bb]) => JSON.parse(a)[0].localeCompare(JSON.parse(b)[0]) || totals(bb).outflow - totals(aa).outflow);
    const ws = sheet(name, "Largest outgoing totals first within each currency. Percentages compare exported outgoing transactions in that currency.",
      ["Currency", groupName, "Outgoing", "Items", "Share of outgoing", "Average payment", "Largest payment", "First payment", "Last payment"],
      sorted.map(([key, items], index) => {
        const [currency, group] = JSON.parse(key) as string[]; const amount = totals(items).outflow;
        const total = currencyOutflow.get(currency) ?? 0;
        const dates = items.map((r) => r.transaction.trade_date).sort(); const r = index + 6;
        const exactGroup = `SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(B${r},"~","~~"),"*","~*"),"?","~?")`;
        return [currency, group, calculated(`SUMIFS(${range("M")},${range("D")},A${r},${range(groupColumn)},${exactGroup})`, amount), items.length,
          calculated(`IF(SUMIFS(${range("M")},${range("D")},A${r})=0,0,C${r}/SUMIFS(${range("M")},${range("D")},A${r}))`, total ? amount / total : 0),
          calculated(`IF(D${r}=0,0,C${r}/D${r})`, amount / items.length), items.reduce((largest, i) => Math.max(largest, outgoing(i.transaction)), 0), dateValue(dates[0]), dateValue(dates[dates.length - 1])];
      }), [16, 30, 22, 14, 22, 22, 22, 22, 22], [3, 6, 7], [5], [8, 9]);
    // ExcelJS serializes data bars through the x14 conditional-formatting
    // extension. Excel desktop can flag that extension as corrupt when it
    // opens the generated workbook, so keep this export to broadly compatible
    // conditional formatting only.
  }
  spendingSheet("Categories", "Category", "J", (r) => label(r.category));

  const holdings = slices.flatMap((s) => s.dashboard.holdings.map((h) => ({ ...h, accountLabel: formatAccountLabel(s.account) })))
    .sort((a, b) => a.market_value.currency.localeCompare(b.market_value.currency) || b.market_value.amount - a.market_value.amount);
  const isCheckingExport = slices.length === 1 && slices[0].account.account_type === "checking";
  if (holdings.length && !isCheckingExport) {
    sheet("Holdings", "Positions ranked by market value within each currency. A holding's weight uses the exported holdings in the same currency.",
      ["Account", "Symbol", "Security", "Type", "Currency", "Quantity", "Price", "Market value", "Cost basis", "Unrealized gain", "Gain %", "Weight", "Daily gain", "As of"],
      holdings.map((h) => {
        const total = holdings.filter((i) => i.market_value.currency === h.market_value.currency).reduce((a, i) => a + i.market_value.amount, 0);
        return [h.accountLabel, h.symbol, h.security_name, label(h.security_type), h.market_value.currency, h.quantity, h.price.amount, h.market_value.amount, h.cost_basis.amount,
          h.unrealized_gain_loss.amount, h.unrealized_gain_loss_percent / 100, total ? h.market_value.amount / total : 0, h.daily_gain_loss.amount, dateValue(h.as_of)];
      }), [32, 16, 45, 20, 14, 20, 18, 22, 22, 22, 18, 18, 22, 22], [6, 7, 8, 9, 10, 13], [11, 12], [14]);
  }

  const txSheet = sheet("Transactions", "Source: authenticated Emerald account transaction records. Display category matches the checking view; original imported category is retained separately.",
    ["Account", "Institution", "Account type", "Currency", "Date", "Settlement date", "Month", "Description", "Transaction type", "Category", "Imported category", "Inflow", "Outflow", "Net", "Fees", "Symbol", "Quantity", "Unit price", "Transaction ID"],
    rows.map(({ account, transaction: t, category }) => [formatAccountLabel(account), account.institution_name, label(account.account_type), t.amount.currency, dateValue(t.trade_date), dateValue(t.settle_date),
      t.trade_date.slice(0, 7), t.description || "No description", label(t.transaction_type), label(category), t.category ?? "", incoming(t), outgoing(t), t.amount.amount, t.fees.amount, t.symbol ?? "", t.quantity, t.price?.amount ?? null, t.id]),
    [32, 24, 22, 14, 20, 20, 16, 78, 24, 26, 26, 20, 20, 20, 18, 16, 18, 20, 40], [12, 13, 14, 15, 17, 18], [], [5, 6]);
  txSheet.views = [{ state: "frozen", ySplit: 5, xSplit: 1, showGridLines: false }];
  rows.forEach((_, index) => {
    txSheet.getCell(index + 6, 12).font = { name: "Calibri", size: 11, color: { argb: "13734E" } };
    txSheet.getCell(index + 6, 13).font = { name: "Calibri", size: 11, color: { argb: "AD5329" } };
  });
  if (rows.length) txSheet.addConditionalFormatting({ ref: `N6:N${rows.length + 5}`, rules: [{ type: "cellIs", operator: "greaterThan", formulae: [0], priority: 2, style: { font: { color: { argb: "13734E" }, bold: true } } }] });
  return workbook;
}
