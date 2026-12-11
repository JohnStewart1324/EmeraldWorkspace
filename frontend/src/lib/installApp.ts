/**
 * "Install the app" support: the service worker, the browser's install prompt
 * (Chrome, Edge, Android), and iPhone/iPad detection for Add to Home Screen.
 */

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let deferredPrompt: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

/** Call once at start-up. Registers the service worker on the live site only. */
export function setUpInstallableApp(): void {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event as InstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    notify();
  });
  const live = window.location.protocol === "https:" && !/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
  if (live && "serviceWorker" in navigator && !window.portfolioDesktop) {
    window.addEventListener("load", () => {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
    });
  }
}

export function onInstallAvailabilityChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True when running as the installed app (from the home screen). */
export function runningAsInstalledApp(): boolean {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function isIosDevice(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** Phones and tablets, where an authenticator app can't scan a QR code shown on the same screen. */
export function isMobileDevice(): boolean {
  return isIosDevice() || /Android/.test(navigator.userAgent);
}

export function canPromptInstall(): boolean {
  return deferredPrompt !== null;
}

/** Shows the browser's own install dialog. Returns true if the person installed the app. */
export async function promptInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  const prompt = deferredPrompt;
  deferredPrompt = null;
  await prompt.prompt();
  const choice = await prompt.userChoice;
  notify();
  return choice.outcome === "accepted";
}

/** The build's main script, e.g. /assets/index-AbC123.js, from a page's HTML. */
export function mainScriptFrom(html: string): string | null {
  return html.match(/\/assets\/index-[\w-]+\.js/)?.[0] ?? null;
}

/**
 * Notice when a newer build is live. Single-page sites never reload on their
 * own, so a tab left open across a deploy keeps running old code. Checks when
 * the tab becomes visible and every 15 minutes; calls onNewVersion once.
 */
export function watchForNewVersion(onNewVersion: () => void): () => void {
  const current = mainScriptFrom(document.documentElement.innerHTML);
  if (!current || window.portfolioDesktop || window.location.protocol !== "https:") return () => undefined;
  let notified = false;
  const check = async () => {
    if (notified || document.visibilityState !== "visible") return;
    try {
      const response = await fetch("/", { cache: "no-store", credentials: "omit" });
      const latest = response.ok ? mainScriptFrom(await response.text()) : null;
      if (latest && latest !== current) {
        notified = true;
        onNewVersion();
      }
    } catch {
      // Offline or blocked: try again later.
    }
  };
  document.addEventListener("visibilitychange", check);
  const timer = window.setInterval(check, 15 * 60 * 1000);
  return () => {
    document.removeEventListener("visibilitychange", check);
    window.clearInterval(timer);
  };
}
