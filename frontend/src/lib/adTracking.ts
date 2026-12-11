/**
 * Advertising conversion tracking: Google Ads, Microsoft Advertising, Reddit, X, LinkedIn and TikTok.
 *
 * Privacy rules enforced here (the Privacy Policy and Cookie Notice describe them):
 * - Nothing loads unless the visitor opted in, and never while the browser sends
 *   Global Privacy Control.
 * - Ad scripts run only on public pages that show no personal data (the home page,
 *   legal and security pages, and the /welcome hand-off page). Never in the signed-in
 *   workspace, on the sign-in screens, or in the demo.
 * - Conversions (account created, subscription bought) fire from /welcome, which
 *   shows no account data, then reload into the app, so ad scripts never run beside
 *   balances or transactions.
 * - No email address, name or financial data is ever passed to an ad platform.
 *
 * Each platform is switched on by its public id in frontend/.env.production.
 * An empty id leaves that platform off. With every id empty nothing loads at all.
 */
import { subscriptionPlans } from "./plans";

export type AdConfig = {
  googleAdsId: string;
  googleSignUpLabel: string;
  googlePurchaseLabel: string;
  redditPixelId: string;
  xPixelId: string;
  xSignUpEventId: string;
  xPurchaseEventId: string;
  linkedInPartnerId: string;
  linkedInSignUpConversionId: string;
  linkedInPurchaseConversionId: string;
  tiktokPixelId: string;
  microsoftUetId: string;
};

export type Conversion =
  | { kind: "sign_up" }
  | { kind: "purchase"; value: number; currency: "USD"; plan: string };

const PENDING_KEY = "emerald.pendingConversion";
const CHECKOUT_KEY = "emerald.checkoutPlan";
export const CONSENT_EVENT = "emerald:ad-consent";
export const PRIVACY_CHOICES_EVENT = "emerald:privacy-choices";
export const WELCOME_PATH = "/welcome";

/** Public pages where ad scripts may run. "" is the signed-out home page. */
const TRACKED_PATHS = new Set(["", "/terms", "/privacy", "/cookies", "/security", WELCOME_PATH]);
/** Query parameters ad links add. Anything else (such as a sign-in code) keeps ads off. */
const CLICK_PARAM = /^(utm_[a-z_]+|gclid|gbraid|wbraid|rdt_cid|twclid|li_fat_id|ttclid|msclkid)$/;

// Ids are placed into script URLs, so each must match its platform's format exactly.
const formats: Record<keyof AdConfig, RegExp> = {
  googleAdsId: /^AW-\d{6,14}$/,
  googleSignUpLabel: /^[A-Za-z0-9_-]{4,40}$/,
  googlePurchaseLabel: /^[A-Za-z0-9_-]{4,40}$/,
  redditPixelId: /^[A-Za-z0-9_]{4,40}$/,
  xPixelId: /^[a-z0-9]{4,12}$/,
  xSignUpEventId: /^tw-[a-z0-9]+-[a-z0-9]+$/,
  xPurchaseEventId: /^tw-[a-z0-9]+-[a-z0-9]+$/,
  linkedInPartnerId: /^\d{4,12}$/,
  linkedInSignUpConversionId: /^\d{4,12}$/,
  linkedInPurchaseConversionId: /^\d{4,12}$/,
  tiktokPixelId: /^[A-Z0-9]{10,30}$/,
  microsoftUetId: /^\d{6,12}$/,
};

/** Keeps only well-formed ids; anything else is treated as not configured. */
export function parseAdConfig(raw: Partial<Record<keyof AdConfig, string | undefined>>): AdConfig {
  const config = {} as AdConfig;
  for (const key of Object.keys(formats) as (keyof AdConfig)[]) {
    const value = (raw[key] ?? "").trim();
    config[key] = formats[key].test(value) ? value : "";
  }
  return config;
}

const env = import.meta.env;
export const adConfig = parseAdConfig({
  googleAdsId: env.VITE_GOOGLE_ADS_ID,
  googleSignUpLabel: env.VITE_GOOGLE_ADS_SIGNUP_LABEL,
  googlePurchaseLabel: env.VITE_GOOGLE_ADS_PURCHASE_LABEL,
  redditPixelId: env.VITE_REDDIT_PIXEL_ID,
  xPixelId: env.VITE_X_PIXEL_ID,
  xSignUpEventId: env.VITE_X_SIGNUP_EVENT_ID,
  xPurchaseEventId: env.VITE_X_PURCHASE_EVENT_ID,
  linkedInPartnerId: env.VITE_LINKEDIN_PARTNER_ID,
  linkedInSignUpConversionId: env.VITE_LINKEDIN_SIGNUP_CONVERSION_ID,
  linkedInPurchaseConversionId: env.VITE_LINKEDIN_PURCHASE_CONVERSION_ID,
  tiktokPixelId: env.VITE_TIKTOK_PIXEL_ID,
  microsoftUetId: env.VITE_MICROSOFT_UET_ID,
});

/** Names of the ad platforms switched on in this build. */
export function activeAdPlatforms(config: AdConfig = adConfig): string[] {
  return [
    config.googleAdsId && "Google Ads",
    config.redditPixelId && "Reddit",
    config.xPixelId && "X",
    config.linkedInPartnerId && "LinkedIn",
    config.tiktokPixelId && "TikTok",
    config.microsoftUetId && "Microsoft Advertising",
  ].filter(Boolean) as string[];
}

export function trackingConfigured(config: AdConfig = adConfig): boolean {
  return activeAdPlatforms(config).length > 0;
}

export function gpcEnabled(): boolean {
  return typeof navigator !== "undefined" && (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

/** The visitor's cookie choices. Necessary storage is always on and isn't recorded here. */
export type ConsentChoices = { analytics: boolean; advertising: boolean };
type SavedConsent = ConsentChoices & { version: number; at: string };

const CONSENT_COOKIE = "emerald_consent";
const CONSENT_VERSION = 2;
const CONSENT_MAX_AGE = 60 * 60 * 24 * 365; // Ask again after a year.
// Used when cookies are blocked, so the choice still holds for this page.
let pageConsent: SavedConsent | null = null;

/**
 * The saved choices, or null when the visitor hasn't chosen yet.
 * Kept in a first-party cookie (not localStorage) so it holds in the demo too,
 * whose storage is replaced by memory.
 */
export function storedConsent(): ConsentChoices | null {
  try {
    const raw = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${CONSENT_COOKIE}=`));
    if (raw) {
      const saved = JSON.parse(decodeURIComponent(raw.slice(CONSENT_COOKIE.length + 1))) as Partial<SavedConsent>;
      if (saved.version === CONSENT_VERSION && typeof saved.analytics === "boolean" && typeof saved.advertising === "boolean") {
        return { analytics: saved.analytics, advertising: saved.advertising };
      }
    }
  } catch {
    // Unreadable cookie: fall through.
  }
  return pageConsent ? { analytics: pageConsent.analytics, advertising: pageConsent.advertising } : null;
}

/** True until the visitor makes a choice; the consent dialog is shown until then. */
export function needsConsentChoice(): boolean {
  return storedConsent() === null;
}

export function analyticsConsentGranted(): boolean {
  return storedConsent()?.analytics === true;
}

/** Advertising needs an explicit opt-in and is always off under Global Privacy Control. */
export function adConsentGranted(): boolean {
  return !gpcEnabled() && storedConsent()?.advertising === true;
}

export function adScriptsLoaded(): boolean {
  return loadedPlatforms.size > 0;
}

export function saveConsent(choices: ConsentChoices) {
  const saved: SavedConsent = {
    analytics: choices.analytics,
    advertising: choices.advertising && !gpcEnabled(),
    version: CONSENT_VERSION,
    at: new Date().toISOString(),
  };
  pageConsent = saved;
  try {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${CONSENT_COOKIE}=${encodeURIComponent(JSON.stringify(saved))}; Max-Age=${CONSENT_MAX_AGE}; Path=/; SameSite=Lax${secure}`;
  } catch {
    // Cookies blocked: the choice lasts for this page only.
  }
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: saved }));
  if (!saved.advertising) {
    clearAdCookies();
    // Loaded ad scripts can't be unloaded; a reload starts the page without them.
    if (adScriptsLoaded()) window.location.reload();
  }
}

export function openPrivacyChoices() {
  window.dispatchEvent(new Event(PRIVACY_CHOICES_EVENT));
}

/** First-party cookies the ad platforms set on Emerald's own domain. */
const AD_COOKIE = /^(_gcl_|_rdt_|_ttp$|ttcsid|_tt_enable_cookie|_twpid|_twclid|li_fat_id|li_sugr|_uet)/;

export function clearAdCookies() {
  if (typeof document === "undefined") return;
  const host = window.location.hostname;
  const domains = ["", host, `.${host.replace(/^www\./, "")}`];
  for (const pair of document.cookie.split(";")) {
    const name = pair.split("=")[0].trim();
    if (!AD_COOKIE.test(name)) continue;
    for (const domain of domains) {
      document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ""}`;
    }
  }
}

/** Ad scripts may run only on a listed public page whose URL carries nothing but ad-click parameters. */
export function urlAllowsAds(url: URL): boolean {
  if (!TRACKED_PATHS.has(url.pathname.replace(/\/+$/, ""))) return false;
  if (url.hash && url.hash !== "#") return false;
  for (const key of url.searchParams.keys()) {
    if (!CLICK_PARAM.test(key)) return false;
  }
  return true;
}

function canRunAds(config: AdConfig): boolean {
  return typeof window !== "undefined"
    && !navigator.webdriver
    && trackingConfigured(config)
    && adConsentGranted()
    && urlAllowsAds(new URL(window.location.href));
}

// ---------------------------------------------------------------------------
// Platform loaders. Each mirrors the platform's official base code, without
// automatic advanced matching or any personal data.

type AnyWindow = Window & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const loadedPlatforms = new Set<string>();

function addScript(src: string): Promise<void> {
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.async = true;
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => resolve(); // A blocked ad script must never break the page.
    document.head.appendChild(script);
  });
}

function loadGoogle(w: AnyWindow, id: string) {
  w.dataLayer = w.dataLayer || [];
  // gtag must push the real arguments object, as Google's snippet does.
  w.gtag = function gtag() { w.dataLayer.push(arguments); }; // eslint-disable-line prefer-rest-params
  w.gtag("consent", "default", { ad_storage: "granted", ad_user_data: "granted", ad_personalization: "granted", analytics_storage: "denied" });
  w.gtag("set", "url_passthrough", false);
  w.gtag("js", new Date());
  w.gtag("config", id, { page_location: `${window.location.origin}${window.location.pathname}`, allow_enhanced_conversions: false });
  return addScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`);
}

function loadReddit(w: AnyWindow, id: string) {
  if (!w.rdt) {
    const rdt: any = function () { // eslint-disable-line @typescript-eslint/no-explicit-any
      rdt.sendEvent ? rdt.sendEvent.apply(rdt, arguments) : rdt.callQueue.push(arguments); // eslint-disable-line prefer-rest-params
    };
    rdt.callQueue = [];
    w.rdt = rdt;
  }
  w.rdt("init", id, { optOut: false, useDecimalCurrencyValues: true });
  w.rdt("track", "PageVisit");
  return addScript(`https://www.redditstatic.com/ads/pixel.js?pixel_id=${encodeURIComponent(id)}`);
}

function loadX(w: AnyWindow, id: string) {
  if (!w.twq) {
    const twq: any = function () { // eslint-disable-line @typescript-eslint/no-explicit-any
      twq.exe ? twq.exe.apply(twq, arguments) : twq.queue.push(arguments); // eslint-disable-line prefer-rest-params
    };
    twq.version = "1.1";
    twq.queue = [];
    w.twq = twq;
  }
  w.twq("config", id);
  return addScript("https://static.ads-twitter.com/uwt.js");
}

function loadLinkedIn(w: AnyWindow, id: string) {
  w._linkedin_partner_id = id;
  w._linkedin_data_partner_ids = w._linkedin_data_partner_ids || [];
  w._linkedin_data_partner_ids.push(id);
  if (!w.lintrk) {
    const lintrk: any = function (a: unknown, b: unknown) { lintrk.q.push([a, b]); }; // eslint-disable-line @typescript-eslint/no-explicit-any
    lintrk.q = [];
    w.lintrk = lintrk;
  }
  return addScript("https://snap.licdn.com/li.lms-analytics/insight.min.js");
}

function loadTikTok(w: AnyWindow, id: string) {
  const name = "ttq";
  w.TiktokAnalyticsObject = name;
  const ttq: any = (w[name] = w[name] || []); // eslint-disable-line @typescript-eslint/no-explicit-any
  ttq.methods = ["page", "track", "identify", "instances", "debug", "on", "off", "once", "ready", "alias", "group", "enableCookie", "disableCookie", "holdConsent", "revokeConsent", "grantConsent"];
  ttq.setAndDefer = (target: any, method: string) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    target[method] = function () { target.push([method].concat(Array.prototype.slice.call(arguments, 0))); }; // eslint-disable-line prefer-rest-params
  };
  for (const method of ttq.methods) ttq.setAndDefer(ttq, method);
  ttq.instance = (instanceId: string) => {
    const instance = ttq._i[instanceId] || [];
    for (const method of ttq.methods) ttq.setAndDefer(instance, method);
    return instance;
  };
  const src = "https://analytics.tiktok.com/i18n/pixel/events.js";
  ttq._i = ttq._i || {};
  ttq._i[id] = [];
  ttq._i[id]._u = src;
  ttq._t = ttq._t || {};
  ttq._t[id] = Date.now();
  ttq._o = ttq._o || {};
  ttq._o[id] = {};
  ttq.page();
  return addScript(`${src}?sdkid=${encodeURIComponent(id)}&lib=${name}`);
}

function loadMicrosoft(w: AnyWindow, id: string) {
  // Microsoft's UET base code. Automatic SPA page tracking stays off so the tag
  // never reports pages beyond the public one it was loaded on.
  w.uetq = w.uetq || [];
  return addScript(`https://bat.bing.net/bat.js?ti=${encodeURIComponent(id)}`).then(() => {
    const UET = w.UET;
    if (typeof UET !== "function" || !Array.isArray(w.uetq)) return;
    const queued = w.uetq;
    w.uetq = new UET({ ti: id, enableAutoSpaTracking: false, q: queued });
    w.uetq.push("pageLoad");
  });
}

/**
 * Loads the configured ad platforms when consent and the page allow it.
 * Resolves once their scripts have loaded (or failed), so callers can fire events.
 */
export async function startAdTracking(config: AdConfig = adConfig): Promise<boolean> {
  if (!canRunAds(config)) return false;
  const w = window as AnyWindow;
  const loads: Promise<void>[] = [];
  const start = (platform: string, id: string, load: (w: AnyWindow, id: string) => Promise<void>) => {
    if (!id || loadedPlatforms.has(platform)) return;
    loadedPlatforms.add(platform);
    loads.push(load(w, id));
  };
  start("google", config.googleAdsId, loadGoogle);
  start("reddit", config.redditPixelId, loadReddit);
  start("x", config.xPixelId, loadX);
  start("linkedin", config.linkedInPartnerId, loadLinkedIn);
  start("tiktok", config.tiktokPixelId, loadTikTok);
  start("microsoft", config.microsoftUetId, loadMicrosoft);
  await Promise.race([Promise.all(loads), new Promise((resolve) => setTimeout(resolve, 4000))]);
  return loadedPlatforms.size > 0;
}

/** Sends one conversion to each loaded platform. Only the event and plan value are sent. */
export function sendConversion(conversion: Conversion, config: AdConfig = adConfig) {
  const w = window as AnyWindow;
  const purchase = conversion.kind === "purchase" ? conversion : null;
  const money = purchase ? { value: purchase.value, currency: purchase.currency } : {};
  const googleLabel = purchase ? config.googlePurchaseLabel : config.googleSignUpLabel;
  const xEvent = purchase ? config.xPurchaseEventId : config.xSignUpEventId;
  const linkedInConversion = purchase ? config.linkedInPurchaseConversionId : config.linkedInSignUpConversionId;

  if (loadedPlatforms.has("google") && googleLabel) {
    w.gtag("event", "conversion", { send_to: `${config.googleAdsId}/${googleLabel}`, ...money });
  }
  if (loadedPlatforms.has("reddit")) {
    w.rdt("track", purchase ? "Purchase" : "SignUp", purchase ? { ...money, itemCount: 1 } : {});
  }
  if (loadedPlatforms.has("x") && xEvent) {
    w.twq("event", xEvent, purchase ? money : {});
  }
  if (loadedPlatforms.has("linkedin") && linkedInConversion) {
    w.lintrk("track", { conversion_id: Number(linkedInConversion) });
  }
  if (loadedPlatforms.has("tiktok")) {
    w.ttq.track(purchase ? "CompletePayment" : "CompleteRegistration", purchase ? { ...money, content_type: "product", content_id: purchase.plan } : {});
  }
  if (loadedPlatforms.has("microsoft") && w.uetq) {
    w.uetq.push("event", purchase ? "purchase" : "sign_up", purchase ? { revenue_value: purchase.value, currency: purchase.currency } : {});
  }
}

// ---------------------------------------------------------------------------
// Conversion hand-off: the app queues a conversion and moves to /welcome,
// which fires it away from any account data and then opens the app.

/**
 * Queues a conversion for /welcome when ads are on and the visitor opted in.
 * Returns true when the caller should go to /welcome instead of the app.
 */
export function queueConversion(conversion: Conversion, config: AdConfig = adConfig): boolean {
  if (!trackingConfigured(config) || !adConsentGranted()) return false;
  try {
    window.sessionStorage.setItem(PENDING_KEY, JSON.stringify(conversion));
    return true;
  } catch {
    return false;
  }
}

/** Reads and removes the queued conversion, so a refresh can't count it twice. */
export function takePendingConversion(): Conversion | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_KEY);
    window.sessionStorage.removeItem(PENDING_KEY);
    const parsed = raw ? (JSON.parse(raw) as Conversion) : null;
    if (parsed?.kind === "sign_up") return { kind: "sign_up" };
    if (parsed?.kind === "purchase" && Number.isFinite(parsed.value) && parsed.value > 0) {
      return { kind: "purchase", value: parsed.value, currency: "USD", plan: String(parsed.plan).slice(0, 20) };
    }
  } catch {
    // Unreadable: nothing to send.
  }
  return null;
}

/** Remembers which plan is being bought, so the return from Stripe can report its value. */
export function rememberCheckoutPlan(planId: string, interval: "month" | "year", trial = false) {
  try {
    window.sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify({ planId, interval, trial }));
  } catch {
    // Storage blocked: the purchase still completes, it just isn't reported to ads.
  }
}

export function purchaseConversionFor(planId: string, interval: string): Conversion | null {
  const plan = subscriptionPlans.find((candidate) => candidate.id === planId);
  if (!plan) return null;
  const value = interval === "year" ? plan.annualAmount : plan.monthlyAmount;
  return value > 0 ? { kind: "purchase", value, currency: "USD", plan: `${plan.id}_${interval}` } : null;
}

/**
 * Runs before the app renders. Stripe returns to /?billing=success|cancelled.
 * A successful purchase is queued for /welcome (when ads are on and allowed);
 * either way the billing parameter is removed from the address bar.
 * Returns true when the page is navigating to /welcome and the app should not render.
 */
export function handleBillingReturn(config: AdConfig = adConfig): boolean {
  if (typeof window === "undefined") return false;
  const url = new URL(window.location.href);
  const status = url.searchParams.get("billing");
  if (!status) return false;
  url.searchParams.delete("billing");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  let checkout: { planId?: string; interval?: string; trial?: boolean } | null = null;
  try {
    checkout = JSON.parse(window.sessionStorage.getItem(CHECKOUT_KEY) ?? "null");
    window.sessionStorage.removeItem(CHECKOUT_KEY);
  } catch {
    checkout = null;
  }
  if (status !== "success" || !checkout?.planId || !checkout.interval) return false;
  // A free trial has not been paid for yet, so it is not reported as a purchase.
  if (checkout.trial) return false;
  const conversion = purchaseConversionFor(checkout.planId, checkout.interval);
  if (conversion && queueConversion(conversion, config)) {
    window.location.replace(WELCOME_PATH);
    return true;
  }
  return false;
}
