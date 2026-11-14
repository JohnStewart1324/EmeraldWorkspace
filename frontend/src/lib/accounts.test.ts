import { describe, expect, it } from "vitest";
import { formatAccountLabel, institutionDisplay, investmentAccounts, isInvestmentAccount, overviewAccounts, sortAccounts } from "./accounts";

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

describe("institution branding", () => {
  it("uses the linked institution instead of the Plaid provider name", () => {
    const display = institutionDisplay({
      id: "chase-plaid",
      name: "Checking",
      account_type: "checking",
      institution_name: "Chase",
      currency: "USD",
      provider: "fidelity_access",
      mask: "7580",
      updated_at: "2026-11-05T00:00:00Z"
    });

    expect(display).toEqual({ name: "Chase", color: "#5aa9ff" });
  });

  it("does not infer an institution from the Plaid integration provider", () => {
    const display = institutionDisplay({
      id: "credit-union-plaid",
      name: "Checking",
      account_type: "checking",
      institution_name: "IQ Credit Union",
      currency: "USD",
      provider: "fidelity_access",
      mask: "1234",
      updated_at: "2026-11-05T00:00:00Z"
    });

    expect(display).toEqual({ name: "IQ Credit Union", color: "#8ed9ad" });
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

describe("overview account precedence", () => {
  it("counts Plaid first and only adds manual accounts with new numbers", () => {
    const accounts = [
      { id: "manual-chase", name: "Checking", account_type: "checking", institution_name: "Chase", currency: "USD", provider: "chase_import", mask: "7580", updated_at: "" },
      { id: "plaid-chase", name: "Checking", account_type: "checking", institution_name: "Chase", currency: "USD", provider: "fidelity_access", mask: "7580", updated_at: "" },
      { id: "manual-iq", name: "Checking", account_type: "checking", institution_name: "IQ Credit Union", currency: "USD", provider: "institution_csv", mask: "1234", updated_at: "" }
    ];
    expect(overviewAccounts(accounts).map((account) => account.id)).toEqual(["plaid-chase", "manual-iq"]);
  });

  it("keeps only one relinked Plaid record for the same masked account", () => {
    const accounts = [
      { id: "new-plaid", name: "Brokerage", account_type: "brokerage", institution_name: "Fidelity", currency: "USD", provider: "fidelity_access", mask: "9021", updated_at: "2026-11-11T00:00:00Z" },
      { id: "old-plaid", name: "Brokerage", account_type: "brokerage", institution_name: "Fidelity", currency: "USD", provider: "fidelity_access", mask: "9021", updated_at: "2026-11-10T00:00:00Z" }
    ];
    expect(overviewAccounts(accounts).map((account) => account.id)).toEqual(["new-plaid"]);
  });
});
