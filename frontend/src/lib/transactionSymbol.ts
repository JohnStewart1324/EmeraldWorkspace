const normalize = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * The Symbol cell for an activity row. Rows without a security (deposits,
 * interest) carry a placeholder symbol built from the action, e.g.
 * ELECTRONIC_FUNDS_TRANSFER_RECEIV for "Electronic Funds Transfer Received";
 * repeating the Type there adds nothing, so show "---".
 */
export function transactionSymbolLabel(symbol: string | null | undefined, transactionType: string): string {
  if (!symbol) return "Cash";
  const normalizedSymbol = normalize(symbol);
  const normalizedType = normalize(transactionType);
  if (normalizedSymbol && normalizedType && normalizedType.startsWith(normalizedSymbol)) return "---";
  return symbol;
}
