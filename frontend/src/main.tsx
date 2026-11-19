import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import { installSelectOnFocus } from "./lib/selectOnFocus";
import { setUpInstallableApp } from "./lib/installApp";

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

// Focusing a field selects its value so typing replaces it.
installSelectOnFocus();

// Installable app: service worker (live site only) and install prompt capture.
setUpInstallableApp();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
