import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { renderStaticPage, staticPages } from "./src/lib/staticPages";

// Writes dist/<page>/index.html for each public page so search engines see its own
// title, summary and canonical address instead of the home page's. The hosting
// rewrite rules (scripts/deploy-frontend.ps1) serve these files at /<page>.
function staticPublicPages(): Plugin {
  let outDir = "dist";
  return {
    name: "emerald-static-public-pages",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const template = readFileSync(join(outDir, "index.html"), "utf8");
      for (const page of staticPages) {
        const directory = join(outDir, page.path.slice(1));
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, "index.html"), renderStaticPage(template, page));
      }
    }
  };
}

export default defineConfig({
  // Routes such as /admin/analytics must load assets from the site root.
  // A relative base would resolve ./assets to /admin/assets on nested routes.
  base: "/",
  plugins: [react(), staticPublicPages()],
  build: {
    // Support iPhones and iPads from iOS/iPadOS 15. Vite's default targets
    // 2023+ browsers and rewrites media queries into range syntax
    // ("width<=700px") that Safari before 16.4 ignores, so older devices
    // would lose every phone and tablet layout.
    target: ["es2020", "safari15", "chrome100", "firefox100", "edge100"],
    cssTarget: ["safari15", "chrome100", "firefox100", "edge100"]
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true
  }
});
