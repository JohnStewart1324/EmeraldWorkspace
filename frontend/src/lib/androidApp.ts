/**
 * Knowing when the site runs inside Emerald's Google Play app (a Trusted Web
 * Activity, see android/README.md).
 *
 * Google Play has rules for selling subscriptions inside apps, so upgrades
 * work differently there (see the plans screen in App.tsx). The app opens
 * `/?utm_source=android-app`, and Android reports it as the referrer. That is
 * remembered for this session only: the app shares storage with the Chrome
 * browser, so a lasting flag would follow the person into ordinary browsing.
 */

const APP_PACKAGE = "com.emeraldworkspace.app";
const SESSION_KEY = "emerald:android-app";

/**
 * Whether the app may send people to the website to pay (Google Play's external
 * content links program). Turn on with VITE_ANDROID_EXTERNAL_PAYMENTS=true only
 * after enrolling in that program in Play Console.
 */
export const ANDROID_EXTERNAL_PAYMENTS = import.meta.env.VITE_ANDROID_EXTERNAL_PAYMENTS === "true";

export function launchedFromAndroidApp(search: string, referrer: string): boolean {
  return new URLSearchParams(search).get("utm_source") === "android-app" || referrer.startsWith(`android-app://${APP_PACKAGE}`);
}

/** Call once at start-up, before the URL is tidied, to remember an app launch. */
export function rememberAndroidApp(): void {
  try {
    if (launchedFromAndroidApp(window.location.search, document.referrer)) {
      window.sessionStorage.setItem(SESSION_KEY, "1");
    }
  } catch {
    // Storage blocked: the page then behaves like the website.
  }
}

export function inAndroidApp(): boolean {
  try {
    return window.sessionStorage.getItem(SESSION_KEY) === "1";
  } catch {
    return false;
  }
}
