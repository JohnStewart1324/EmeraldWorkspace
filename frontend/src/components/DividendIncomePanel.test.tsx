import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DividendIncomePanel, summarizeDividendIncome } from "./DividendIncomePanel";
import type { MonthlyIncome } from "../types/portfolio";

const usd = (amount: number) => ({ amount, currency: "USD" });

function trailingYear(amounts: number[]): MonthlyIncome[] {
  // Dec 2025 .. Nov 2026
  return amounts.map((amount, index) => {
    const date = new Date(2025, 11 + index, 1);
    return {
      month: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`,
      amount: usd(amount)
    };
  });
}

describe("summarizeDividendIncome", () => {
  it("totals the trailing year and the current calendar year separately", () => {
    const income = trailingYear([40, 0, 0, 12.5, 0, 0, 13, 0, 0, 14, 0, 2.25]);
    const summary = summarizeDividendIncome(income, new Date(2026, 10, 14));

    expect(summary.trailingTotal).toBeCloseTo(81.75);
    expect(summary.yearToDate).toBeCloseTo(41.75); // excludes December 2025
    expect(summary.bars[0].label).toBe("Dec");
    expect(summary.bars[summary.bars.length - 1].inProgress).toBe(true);
    expect(summary.bars.filter((bar) => bar.inProgress)).toHaveLength(1);
  });
});

describe("DividendIncomePanel", () => {
  it("shows the headline totals", () => {
    const html = renderToStaticMarkup(
      <DividendIncomePanel income={trailingYear([40, 0, 0, 12.5, 0, 0, 13, 0, 0, 14, 0, 2.25])} referenceDate={new Date(2026, 10, 14)} />
    );
    expect(html).toContain("Dividend income by month");
    expect(html).toContain("$81.75");
    expect(html).toContain("$41.75");
  });

  it("explains an empty year instead of drawing empty bars", () => {
    const html = renderToStaticMarkup(<DividendIncomePanel income={trailingYear(Array(12).fill(0))} />);
    expect(html).toContain("No dividends or interest were paid in the last 12 months.");
  });

  it("renders nothing without data", () => {
    expect(renderToStaticMarkup(<DividendIncomePanel income={[]} />)).toBe("");
  });
});
