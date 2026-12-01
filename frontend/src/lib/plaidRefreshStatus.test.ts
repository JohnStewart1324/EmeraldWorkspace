import { describe, expect, it } from "vitest";
import { shouldShowPlaidRefreshStatus, type PlaidStatusContext } from "./plaidRefreshStatus";

const plaid = { id: "plaid-brokerage", provider: "plaid" };
const manual = { id: "manual-brokerage", provider: "manual" };
const csv = { id: "csv-checking", provider: "csv_import" };

const base: PlaidStatusContext = {
  demo: false,
  plan: "plus",
  accounts: [plaid, manual, csv],
  selectedAccountId: plaid.id
};

describe("shouldShowPlaidRefreshStatus", () => {
  it("shows for a Plus or Pro user viewing a Plaid-linked account", () => {
    expect(shouldShowPlaidRefreshStatus(base)).toBe(true);
    expect(shouldShowPlaidRefreshStatus({ ...base, plan: "pro" })).toBe(true);
  });

  it("treats legacy Fidelity Access connections as Plaid-linked", () => {
    const fidelity = { id: "fid", provider: "fidelity_access" };
    expect(shouldShowPlaidRefreshStatus({ ...base, accounts: [fidelity], selectedAccountId: "fid" })).toBe(true);
  });

  it("hides on the Basic plan", () => {
    expect(shouldShowPlaidRefreshStatus({ ...base, plan: "basic" })).toBe(false);
  });

  it("hides when the selected account is manual or imported", () => {
    expect(shouldShowPlaidRefreshStatus({ ...base, selectedAccountId: manual.id })).toBe(false);
    expect(shouldShowPlaidRefreshStatus({ ...base, selectedAccountId: csv.id })).toBe(false);
  });

  it("hides when no account is Plaid-linked", () => {
    expect(shouldShowPlaidRefreshStatus({ ...base, accounts: [manual, csv], selectedAccountId: manual.id })).toBe(false);
  });

  it("hides on the overview (no account selected) and for unknown accounts", () => {
    expect(shouldShowPlaidRefreshStatus({ ...base, selectedAccountId: null })).toBe(false);
    expect(shouldShowPlaidRefreshStatus({ ...base, selectedAccountId: "missing" })).toBe(false);
  });

  it("never shows in the demo", () => {
    expect(shouldShowPlaidRefreshStatus({ ...base, demo: true })).toBe(false);
  });
});
