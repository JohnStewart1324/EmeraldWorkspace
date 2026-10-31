export function portfolioLoadState(loading: boolean, accountCount: number, error: string | null) {
  if (loading) return "loading";
  if (accountCount > 0) return "ready";
  // An empty API result is onboarding; a failed API request is not evidence of no data.
  return error ? "error" : "empty";
}
