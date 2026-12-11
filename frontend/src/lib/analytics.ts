import { recordAnalyticsEvent } from "./api";
import { analyticsConsentGranted } from "./adTracking";

const SESSION_KEY = "emerald.analytics.session";
const SOURCE_KEY = "emerald.analytics.source";
// A source is remembered this long, so a visitor who signs up days later is still credited.
const SOURCE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// Keep in step with ALLOWED_EVENTS in app/interfaces/api/routes/admin.py.
const allowedEvents = new Set([
  "page_view", "sign_in_started", "report_exported", "admin_viewed",
  "sign_up_started", "sign_up_google_started", "sign_up_submitted", "sign_up_rejected", "sign_up_email_confirmed", "sign_up_mfa_setup_shown",
]);

function sessionId() {
  const current = window.sessionStorage.getItem(SESSION_KEY);
  if (current) return current;
  const next = crypto.randomUUID();
  window.sessionStorage.setItem(SESSION_KEY, next);
  return next;
}

/** Sites people arrive from, grouped under one short name (any subdomain matches). */
const KNOWN_SITES: Array<[string, string]> = [
  ["reddit.com", "reddit"], ["redd.it", "reddit"],
  ["news.ycombinator.com", "hackernews"], ["producthunt.com", "producthunt"],
  ["google.", "google"], ["bing.com", "bing"], ["duckduckgo.com", "duckduckgo"], ["search.yahoo.com", "yahoo"],
  ["chatgpt.com", "chatgpt"], ["perplexity.ai", "perplexity"],
  ["t.co", "x"], ["x.com", "x"], ["twitter.com", "x"],
  ["facebook.com", "facebook"], ["fb.com", "facebook"], ["instagram.com", "instagram"],
  ["linkedin.com", "linkedin"], ["lnkd.in", "linkedin"],
  ["youtube.com", "youtube"], ["youtu.be", "youtube"], ["tiktok.com", "tiktok"],
  ["alternativeto.net", "alternativeto"], ["saashub.com", "saashub"], ["indiehackers.com", "indiehackers"],
];

/** Hops inside Emerald's own sign-in and payment flow; they never replace the real source. */
const OWN_FLOW = ["emeraldworkspace.com", "amplifyapp.com", "amazoncognito.com", "accounts.google.com", "stripe.com", "localhost"];

function hostMatches(host: string, domain: string) {
  if (domain.endsWith(".")) return host.startsWith(domain) || host.includes(`.${domain}`);
  return host === domain || host.endsWith(`.${domain}`);
}

/** Lowercase letters, digits, dot, dash and underscore only: what the server accepts. */
export function cleanSource(value: string | null | undefined): string | null {
  const cleaned = (value ?? "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 80);
  return cleaned || null;
}

/** Click IDs ad platforms add to every ad click, for ads whose link has no ?ref= tag. */
const AD_CLICK_IDS: Array<[string, string]> = [
  ["rdt_cid", "reddit-ads"], ["gclid", "google-ads"], ["gbraid", "google-ads"], ["wbraid", "google-ads"],
  ["fbclid", "facebook-ads"], ["twclid", "x-ads"], ["li_fat_id", "linkedin-ads"], ["ttclid", "tiktok-ads"],
];

/** Where this page load came from: a ?ref= / ?utm_source= tag first, then an ad click ID, then the referring site. */
export function sourceFromLanding(search: string, referrer: string): string | null {
  const params = new URLSearchParams(search);
  const tagged = cleanSource(params.get("ref") ?? params.get("utm_source") ?? params.get("source"));
  if (tagged) return tagged;
  const adClick = AD_CLICK_IDS.find(([param]) => params.has(param));
  if (adClick) return adClick[1];
  if (!referrer) return null;
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
  if (OWN_FLOW.some((domain) => hostMatches(host, domain))) return null;
  const known = KNOWN_SITES.find(([domain]) => hostMatches(host, domain));
  return known ? known[1] : cleanSource(host);
}

function storedSource(): string | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(SOURCE_KEY) ?? "null") as { source?: string; at?: number } | null;
    if (saved?.source && typeof saved.at === "number" && Date.now() - saved.at < SOURCE_TTL_MS) return cleanSource(saved.source);
  } catch {
    // Ignore an unreadable value; it is replaced on the next tagged visit.
  }
  return null;
}

// Read once at start-up, before in-app navigation (for example to /sign-up) drops the ?ref= tag.
let landingSource: string | null | undefined =
  typeof window === "undefined" ? undefined : sourceFromLanding(window.location.search, document.referrer);

/**
 * The source to credit: this visit's tag or referring site, otherwise the last one seen in
 * the past 30 days, otherwise "direct". Remembered only when the visitor allowed Analytics.
 */
export function currentSource(): string {
  if (typeof window === "undefined") return "direct";
  if (landingSource === undefined) landingSource = sourceFromLanding(window.location.search, document.referrer);
  if (landingSource && analyticsConsentGranted()) {
    try {
      window.localStorage.setItem(SOURCE_KEY, JSON.stringify({ source: landingSource, at: Date.now() }));
    } catch {
      // Storage can be unavailable (private mode); the source is still sent for this visit.
    }
  }
  return landingSource ?? storedSource() ?? "direct";
}

/** The source to send with the first sign-in, or nothing when Analytics is not allowed. */
export function sourceForSignUp(): string | undefined {
  return analyticsConsentGranted() ? currentSource() : undefined;
}

export function trackAnalyticsEvent(eventName: string) {
  if (typeof window === "undefined" || !allowedEvents.has(eventName)) return;
  // Automated browsers (crawlers, test tools) announce themselves; don't count them as visitors.
  if (navigator.webdriver) return;
  // Emerald's own usage counts run only when the visitor allowed Analytics cookies.
  if (!analyticsConsentGranted()) return;
  void recordAnalyticsEvent({ event_name: eventName, path: window.location.pathname || "/", session_id: sessionId(), source: currentSource() });
}

let pageViewSent = false;

/** Counts this page load once; called again after Analytics is allowed, for the first visit. */
export function trackPageView() {
  if (pageViewSent || !analyticsConsentGranted()) return;
  pageViewSent = true;
  trackAnalyticsEvent("page_view");
}
