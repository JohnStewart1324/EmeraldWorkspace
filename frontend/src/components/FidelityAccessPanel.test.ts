import { expect, it } from "vitest";
import {
  shouldKeepLinkPanelOpen,
  updateAccessActions,
  updateAccessLabel
} from "./FidelityAccessPanel";

it("keeps the link panel open when an existing Plaid Item needs an access update", () => {
  expect(shouldKeepLinkPanelOpen({
    consent_required_connections: [
      { connection_id: "brokerage-item", institution_name: "Fidelity", account_masks: ["7067"] }
    ]
  })).toBe(true);
});

it("allows the panel to close after a refresh that needs no access update", () => {
  expect(shouldKeepLinkPanelOpen({ consent_required_connections: [] })).toBe(false);
});

it("names the specific linked account in an access-update action", () => {
  expect(updateAccessLabel(["7067"])).toBe("Update access for account ••••7067");
});

it("creates one update action for a connection with multiple linked accounts", () => {
  const actions = updateAccessActions([{
    connection_id: "fidelity-item", institution_name: "Fidelity", account_masks: ["5603", "7067"]
  }]);

  expect(actions).toHaveLength(1);
  expect(updateAccessLabel(actions[0].connection.account_masks)).toBe(
    "Update access for accounts ••••5603, ••••7067"
  );
});

it("never falls back to an institution or this-account label", () => {
  expect(updateAccessLabel([])).toBe("Update access for account number (unavailable)");
});
