import { recordAnalyticsEvent } from "./api";
import { analyticsConsentGranted } from "./adTracking";

const SESSION_KEY = "emerald.analytics.session";
const allowedEvents = new Set(["page_view", "sign_in_started", "sign_up_started", "report_exported", "admin_viewed"]);

function sessionId() {
  const current = window.sessionStorage.getItem(SESSION_KEY);
  if (current) return current;
  const next = crypto.randomUUID();
  window.sessionStorage.setItem(SESSION_KEY, next);
  return next;
}

export function trackAnalyticsEvent(eventName: string) {
  if (typeof window === "undefined" || !allowedEvents.has(eventName)) return;
  // Automated browsers (crawlers, test tools) announce themselves; don't count them as visitors.
  if (navigator.webdriver) return;
  // Emerald's own usage counts run only when the visitor allowed Analytics cookies.
  if (!analyticsConsentGranted()) return;
  void recordAnalyticsEvent({ event_name: eventName, path: window.location.pathname || "/", session_id: sessionId() });
}

let pageViewSent = false;

/** Counts this page load once; called again after Analytics is allowed, for the first visit. */
export function trackPageView() {
  if (pageViewSent || !analyticsConsentGranted()) return;
  pageViewSent = true;
  trackAnalyticsEvent("page_view");
}
