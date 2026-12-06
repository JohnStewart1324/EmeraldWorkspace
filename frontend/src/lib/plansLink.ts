/**
 * Links like https://www.emeraldworkspace.com/?plans=1 (used in plan-limit
 * emails) open the plans screen. The request is remembered for this tab so it
 * survives signing in first.
 */

const KEY = "emerald:open-plans";

export function rememberPlansRequest(): void {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get("plans") !== "1") return;
    window.sessionStorage.setItem(KEY, "1");
    url.searchParams.delete("plans");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Storage blocked: the link then just opens the app.
  }
}

/** True once if a plans link was opened in this tab; clears the request. */
export function takePlansRequest(): boolean {
  try {
    if (window.sessionStorage.getItem(KEY) !== "1") return false;
    window.sessionStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}
