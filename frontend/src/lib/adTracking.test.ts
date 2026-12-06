import { afterEach, describe, expect, it, vi } from "vitest";
import {
  activeAdPlatforms,
  adConsentGranted,
  analyticsConsentGranted,
  needsConsentChoice,
  parseAdConfig,
  purchaseConversionFor,
  queueConversion,
  saveConsent,
  takePendingConversion,
  trackingConfigured,
  urlAllowsAds,
} from "./adTracking";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

function stubBrowser({ consent, gpc = false }: { consent?: { analytics: boolean; advertising: boolean }; gpc?: boolean }) {
  const jar = new Map<string, string>();
  if (consent) jar.set("emerald_consent", encodeURIComponent(JSON.stringify({ ...consent, version: 2, at: "2026-11-19" })));
  vi.stubGlobal("document", {
    get cookie() { return [...jar].map(([name, value]) => `${name}=${value}`).join("; "); },
    set cookie(value: string) {
      const [pair] = value.split(";");
      const at = pair.indexOf("=");
      if (/Max-Age=0/.test(value)) jar.delete(pair.slice(0, at));
      else jar.set(pair.slice(0, at), pair.slice(at + 1));
    },
  });
  vi.stubGlobal("window", {
    localStorage: memoryStorage(),
    sessionStorage: memoryStorage(),
    location: { protocol: "https:", hostname: "www.emeraldworkspace.com", reload: vi.fn() },
    dispatchEvent: vi.fn(),
  });
  vi.stubGlobal("CustomEvent", class { constructor(public type: string, public init?: unknown) {} });
  vi.stubGlobal("navigator", { globalPrivacyControl: gpc, webdriver: false });
}

const configured = parseAdConfig({ googleAdsId: "AW-123456789", redditPixelId: "a2_abc123" });

afterEach(() => vi.unstubAllGlobals());

describe("parseAdConfig", () => {
  it("keeps well-formed ids and drops malformed ones", () => {
    const config = parseAdConfig({
      googleAdsId: " AW-123456789 ",
      googleSignUpLabel: "AbC_12-x",
      redditPixelId: "a2_abc123",
      xPixelId: "o1abc",
      linkedInPartnerId: "1234567",
      tiktokPixelId: "\"><script>alert(1)</script>",
    });
    expect(config.googleAdsId).toBe("AW-123456789");
    expect(config.googleSignUpLabel).toBe("AbC_12-x");
    expect(config.tiktokPixelId).toBe("");
    expect(activeAdPlatforms(config)).toEqual(["Google Ads", "Reddit", "X", "LinkedIn"]);
  });

  it("accepts a numeric Microsoft UET tag id only", () => {
    expect(parseAdConfig({ microsoftUetId: "187302945" }).microsoftUetId).toBe("187302945");
    expect(activeAdPlatforms(parseAdConfig({ microsoftUetId: "187302945" }))).toEqual(["Microsoft Advertising"]);
    expect(parseAdConfig({ microsoftUetId: "18730x945" }).microsoftUetId).toBe("");
  });

  it("treats an empty configuration as tracking off", () => {
    expect(trackingConfigured(parseAdConfig({}))).toBe(false);
  });
});

describe("urlAllowsAds", () => {
  it("allows public pages with only ad-click parameters", () => {
    expect(urlAllowsAds(new URL("https://www.emeraldworkspace.com/"))).toBe(true);
    expect(urlAllowsAds(new URL("https://www.emeraldworkspace.com/?utm_source=reddit&gclid=x1"))).toBe(true);
    expect(urlAllowsAds(new URL("https://www.emeraldworkspace.com/privacy"))).toBe(true);
    expect(urlAllowsAds(new URL("https://www.emeraldworkspace.com/welcome"))).toBe(true);
    expect(urlAllowsAds(new URL("https://www.emeraldworkspace.com/?utm_source=bing-ads&msclkid=abc123"))).toBe(true);
  });

  it("blocks sign-in, demo, admin, and URLs carrying anything else", () => {
    expect(urlAllowsAds(new URL("https://www.emeraldworkspace.com/sign-up"))).toBe(false);
    expect(urlAllowsAds(new URL("https://www.emeraldworkspace.com/demo"))).toBe(false);
    expect(urlAllowsAds(new URL("https://www.emeraldworkspace.com/admin/analytics"))).toBe(false);
    expect(urlAllowsAds(new URL("https://www.emeraldworkspace.com/?code=abc&state=xyz"))).toBe(false);
    expect(urlAllowsAds(new URL("https://www.emeraldworkspace.com/#id_token=abc"))).toBe(false);
  });
});

describe("consent", () => {
  // Runs first: a saved choice also lasts in page memory for the rest of the file.
  it("asks again when the saved choice is from an older version", () => {
    stubBrowser({});
    document.cookie = `emerald_consent=${encodeURIComponent(JSON.stringify({ choice: "granted", version: 1 }))}`;
    expect(needsConsentChoice()).toBe(true);
  });

  it("asks until a choice is saved, then remembers it in a cookie", () => {
    stubBrowser({});
    expect(needsConsentChoice()).toBe(true);
    expect(adConsentGranted()).toBe(false);
    expect(analyticsConsentGranted()).toBe(false);
    saveConsent({ analytics: true, advertising: false });
    expect(needsConsentChoice()).toBe(false);
    expect(analyticsConsentGranted()).toBe(true);
    expect(adConsentGranted()).toBe(false);
    expect(document.cookie).toContain("emerald_consent=");
  });

  it("honors Global Privacy Control over a saved Accept", () => {
    stubBrowser({ consent: { analytics: true, advertising: true }, gpc: true });
    expect(adConsentGranted()).toBe(false);
    expect(analyticsConsentGranted()).toBe(true);
  });

  it("does not queue conversions without advertising consent", () => {
    stubBrowser({ consent: { analytics: true, advertising: false } });
    expect(queueConversion({ kind: "sign_up" }, configured)).toBe(false);
  });

  it("queues a conversion once and clears it after reading", () => {
    stubBrowser({ consent: { analytics: false, advertising: true } });
    const purchase = purchaseConversionFor("plus", "year");
    expect(purchase).toEqual({ kind: "purchase", value: 99, currency: "USD", plan: "plus_year" });
    expect(queueConversion(purchase!, configured)).toBe(true);
    expect(takePendingConversion()).toEqual(purchase);
    expect(takePendingConversion()).toBeNull();
  });
});

describe("purchaseConversionFor", () => {
  it("uses the plan price for the billing interval and ignores free or unknown plans", () => {
    expect(purchaseConversionFor("pro", "month")).toMatchObject({ value: 19.99, plan: "pro_month" });
    expect(purchaseConversionFor("basic", "month")).toBeNull();
    expect(purchaseConversionFor("gold", "month")).toBeNull();
  });
});
