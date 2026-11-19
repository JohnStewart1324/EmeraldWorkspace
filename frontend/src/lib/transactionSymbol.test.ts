import { describe, expect, it } from "vitest";
import { transactionSymbolLabel } from "./transactionSymbol";

describe("transactionSymbolLabel", () => {
  it("shows --- when the symbol only repeats the type", () => {
    expect(transactionSymbolLabel("INTEREST_EARNED", "interest_earned")).toBe("---");
    expect(transactionSymbolLabel("INTEREST_EARNED", "Interest Earned")).toBe("---");
  });

  it("treats a truncated placeholder symbol as a repeat", () => {
    expect(transactionSymbolLabel("ELECTRONIC_FUNDS_TRANSFER_RECEIV", "electronic_funds_transfer_received")).toBe("---");
  });

  it("keeps real ticker symbols", () => {
    expect(transactionSymbolLabel("BND", "dividend_received")).toBe("BND");
    expect(transactionSymbolLabel("VTI", "you_bought")).toBe("VTI");
  });

  it("labels rows without a symbol as Cash", () => {
    expect(transactionSymbolLabel("", "deposit")).toBe("Cash");
    expect(transactionSymbolLabel(null, "deposit")).toBe("Cash");
  });
});
