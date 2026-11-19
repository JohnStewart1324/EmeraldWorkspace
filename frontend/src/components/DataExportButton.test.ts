import { describe, expect, it } from "vitest";
import { csvCell, formatLockedFor } from "./DataExportButton";

describe("csvCell", () => {
  it("keeps formula-like text from running in spreadsheet apps", () => {
    expect(csvCell("=HYPERLINK(\"http://x\",\"pay\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\",\"\"pay\"\")\"");
    expect(csvCell("+1+2")).toBe("'+1+2");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("-2+3")).toBe("'-2+3");
  });

  it("leaves numbers and ordinary text unchanged", () => {
    expect(csvCell(-42.5)).toBe("-42.5");
    expect(csvCell("Coffee, large")).toBe("\"Coffee, large\"");
    expect(csvCell("Groceries")).toBe("Groceries");
    expect(csvCell(null)).toBe("");
  });
});

describe("export formats by plan", () => {
  it("keeps Excel for Pro and emailed reports for Plus and Pro", () => {
    expect(formatLockedFor("excel", "basic")).toBe(true);
    expect(formatLockedFor("excel", "plus")).toBe(true);
    expect(formatLockedFor("excel", "pro")).toBe(false);
    expect(formatLockedFor("ai-email", "basic")).toBe(true);
    expect(formatLockedFor("ai-email", "plus")).toBe(false);
    expect(formatLockedFor("ai-email", "pro")).toBe(false);
    for (const format of ["csv", "pdf", "json", "ai-report"] as const) {
      expect(formatLockedFor(format, "basic")).toBe(false);
    }
  });
});
