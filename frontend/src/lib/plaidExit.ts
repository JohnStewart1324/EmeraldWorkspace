type PlaidExitError = { error_code?: string | null; error_type?: string | null; display_message?: string | null } | null | undefined;

/** Turn Plaid Link's onExit result into a message that says what actually happened. */
export function plaidExitMessage(error: PlaidExitError, institutionName?: string | null): string {
  const bank = institutionName?.trim() || "This institution";
  switch (error?.error_code) {
    case "INSTITUTION_REGISTRATION_REQUIRED":
      return `${bank} can't be linked through Plaid yet; Emerald is still waiting for ${bank === "This institution" ? "its" : bank + "'s"} approval. Upload a statement instead for now.`;
    case "INSTITUTION_NOT_SUPPORTED":
    case "INSTITUTION_NO_LONGER_SUPPORTED":
      return `${bank} isn't supported by Plaid. Upload a statement instead.`;
    case "INSTITUTION_DOWN":
    case "INSTITUTION_NOT_RESPONDING":
    case "INSTITUTION_NOT_AVAILABLE":
      return `${bank} isn't responding right now. Try again later, or upload a statement instead.`;
  }
  if (error?.display_message) return error.display_message;
  if (error) return `Plaid couldn't complete the connection (${error.error_code ?? "unknown error"}). Try again later.`;
  return "Plaid connection was canceled.";
}
