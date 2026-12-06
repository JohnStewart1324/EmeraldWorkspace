// Must run first: the public demo swaps browser storage for memory before anything reads it.
import "./lib/demoStorage";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import { installSelectOnFocus } from "./lib/selectOnFocus";
import { setUpInstallableApp } from "./lib/installApp";
import { rememberAndroidApp } from "./lib/androidApp";
import { rememberPlansRequest } from "./lib/plansLink";
import { handleBillingReturn, WELCOME_PATH } from "./lib/adTracking";
import { ConversionHandoff, CookieConsent } from "./components/CookieConsent";

// Public and loading surfaces always begin in light mode. The authenticated
// app applies an explicitly saved dark preference after the auth state is known.
const initialTheme = "light";
document.documentElement.dataset.theme = initialTheme;
document.body.dataset.theme = initialTheme;

const desktop = window.portfolioDesktop;
if (desktop?.platform) {
  document.documentElement.classList.add("electron");
  document.documentElement.classList.add(`electron-${desktop.platform}`);
}

// Back/Forward can restore a frozen copy of the page from the browser's memory,
// including a dashboard after sign-out. Reload instead, so the app checks the
// sign-in again and a signed-out visitor sees the home page, not old balances.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) window.location.reload();
});

// Inside the Google Play app, upgrades work differently (see lib/androidApp.ts).
rememberAndroidApp();
// "Compare plans" links in emails open the plans screen after sign-in.
rememberPlansRequest();

// Focusing a field selects its value so typing replaces it.
installSelectOnFocus();

// Installable app: service worker (live site only) and install prompt capture.
setUpInstallableApp();

// Returning from Stripe: a purchase may be reported to ad platforms from /welcome
// (only with consent), so the app itself never runs ad scripts.
const leavingForWelcome = handleBillingReturn();
const onWelcome = window.location.pathname.replace(/\/+$/, "") === WELCOME_PATH;

if (!leavingForWelcome) {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      {onWelcome ? <ConversionHandoff /> : <App />}
      {/* Asks for cookie choices before anything else on a first visit. */}
      <CookieConsent />
    </React.StrictMode>
  );
}
