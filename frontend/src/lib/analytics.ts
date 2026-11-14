import { recordAnalyticsEvent } from "./api";

const SESSION_KEY = "emerald.analytics.session";
const allowedEvents = new Set(["page_view", "sign_in_started", "sign_in_completed", "sign_up_started", "sign_up_completed", "import_completed", "report_exported", "admin_viewed"]);

function sessionId() {
  const current = window.sessionStorage.getItem(SESSION_KEY);
  if (current) return current;
  const next = crypto.randomUUID();
  window.sessionStorage.setItem(SESSION_KEY, next);
  return next;
}

export function trackAnalyticsEvent(eventName: string) {
  if (typeof window === "undefined" || !allowedEvents.has(eventName)) return;
  void recordAnalyticsEvent({ event_name: eventName, path: window.location.pathname || "/", session_id: sessionId() });
}

export function trackPageView() { trackAnalyticsEvent("page_view"); }
