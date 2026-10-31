import { describe, expect, it } from "vitest";
import { formatAccountLabel, investmentAccounts, isInvestmentAccount, sortAccounts } from "./accounts";

describe("formatAccountLabel", () => {
  it("does not repeat a mask already included in the account name", () => {
    expect(formatAccountLabel({
      id: "checking",
      name: "Chase Checking 7580",
      account_type: "checking",
      institution_name: "Chase",
      currency: "USD",
      provider: "chase",
      mask: "7580",
      updated_at: "2026-10-22T00:00:00Z"
    })).toBe("Chase Checking ...7580");
  });
});

describe("sortAccounts", () => {
  it("puts the default account type first", () => {
    const accounts = [
      { id: "brokerage", name: "Brokerage", account_type: "brokerage", institution_name: "", currency: "USD", provider: "", mask: "", updated_at: "" },
      { id: "checking", name: "Checking", account_type: "checking", institution_name: "", currency: "USD", provider: "", mask: "", updated_at: "" }
    ];

    expect(sortAccounts(accounts).map((account) => account.id)).toEqual(["checking", "brokerage"]);
  });
});

describe("account classification", () => {
  it("keeps deposit and credit accounts out of investment accounts", () => {
    expect(isInvestmentAccount({ id: "savings", name: "Savings", account_type: "savings", institution_name: "", currency: "USD", provider: "", mask: "", updated_at: "" })).toBe(false);
    expect(isInvestmentAccount({ id: "credit", name: "Credit", account_type: "credit", institution_name: "", currency: "USD", provider: "", mask: "", updated_at: "" })).toBe(false);
    expect(investmentAccounts([
      { id: "savings", name: "Savings", account_type: "savings", institution_name: "", currency: "USD", provider: "", mask: "", updated_at: "" },
      { id: "brokerage", name: "Brokerage", account_type: "brokerage", institution_name: "", currency: "USD", provider: "", mask: "", updated_at: "" }
    ]).map((account) => account.id)).toEqual(["brokerage"]);
  });
});
