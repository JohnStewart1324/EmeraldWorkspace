/**
 * The public demo at /demo runs the full app on fictional sample data.
 * It never signs in and never calls the portfolio API: every request is
 * answered in the browser from /demo-data.json (see demoApi.ts).
 */
export const DEMO_PATH = "/demo";

export function isDemoMode(): boolean {
  if (typeof window === "undefined") return false;
  const path = window.location.pathname.replace(/\/+$/, "");
  return path === DEMO_PATH;
}

export const DEMO_EMAIL_LABEL = "Demo account · sample data";

export const DEMO_AI_MESSAGE =
  "Emerald AI is turned off in the demo. Create a free account to try it on your own data.";

export const DEMO_ACTION_MESSAGE =
  "This isn't available in the demo. Create a free account to use it with your own data.";
