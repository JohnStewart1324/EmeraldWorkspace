import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

const desktop = window.portfolioDesktop;
if (desktop?.platform) {
  document.documentElement.classList.add("electron");
  document.documentElement.classList.add(`electron-${desktop.platform}`);
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
