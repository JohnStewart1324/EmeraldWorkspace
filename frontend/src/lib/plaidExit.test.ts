import { describe, expect, it } from "vitest";
import { plaidExitMessage } from "./plaidExit";

describe("plaidExitMessage", () => {
  it("explains institutions that still need Plaid registration", () => {
    const message = plaidExitMessage({ error_code: "INSTITUTION_REGISTRATION_REQUIRED", error_type: "INSTITUTION_ERROR" }, "Fidelity");
    expect(message).toContain("Fidelity can't be linked through Plaid yet");
    expect(message).toContain("Upload a statement");
  });

  it("prefers Plaid's display message for other errors", () => {
    expect(plaidExitMessage({ error_code: "ITEM_LOCKED", display_message: "Your account is locked." })).toBe("Your account is locked.");
  });

  it("names the error code when Plaid gives no message", () => {
    expect(plaidExitMessage({ error_code: "INTERNAL_SERVER_ERROR" })).toContain("INTERNAL_SERVER_ERROR");
  });

  it("treats a user-closed Link as a cancel", () => {
    expect(plaidExitMessage(null)).toBe("Plaid connection was canceled.");
  });
});
