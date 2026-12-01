import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BudgetAmountInput, groupCurrentMonthSpending, sanitizeBudgetAmount } from "./BudgetingPanel";
import type { Transaction } from "../types/portfolio";

describe("BudgetAmountInput", () => {
  // A type="number" box has spin arrows that repeat while held; when the
  // browser missed the release, the amount climbed by itself.
  it("renders a text box with no spin arrows", () => {
    const html = renderToStaticMarkup(
      <BudgetAmountInput label="Fitness monthly dollars" amount={0} disabled={false} onAmountChange={() => undefined} />
    );
    expect(html).toContain('type="text"');
    expect(html).not.toContain('type="number"');
    expect(html).toContain('inputMode="decimal"');
    expect(html).toContain('value="0"');
  });
});

describe("sanitizeBudgetAmount", () => {
  it("keeps digits and one decimal point", () => {
    expect(sanitizeBudgetAmount("1,250")).toBe("1250");
    expect(sanitizeBudgetAmount("$12.5.0")).toBe("12.50");
    expect(sanitizeBudgetAmount("-40")).toBe("40");
    expect(sanitizeBudgetAmount("")).toBe("");
  });
});

describe("groupCurrentMonthSpending", () => {
  const tx = (id: string, date: string, amount: number, category: string) => ({
    id, trade_date: date, amount: { amount, currency: "USD" }, category, description: "Store"
  }) as unknown as Transaction;

  it("sums and lists this month's spending by category, newest first", () => {
    const { spending, transactions } = groupCurrentMonthSpending([
      tx("a", "2026-11-02", -20, "groceries"),
      tx("b", "2026-11-20", -5, "groceries"),
      tx("c", "2026-10-30", -100, "groceries"),
      tx("d", "2026-11-03", 50, "groceries")
    ], "2026-11");
    expect(spending.get("groceries")).toBe(25);
    expect(transactions.get("groceries")?.map((item) => item.id)).toEqual(["b", "a"]);
  });
});
