import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Routes such as /admin/analytics must load assets from the site root.
  // A relative base would resolve ./assets to /admin/assets on nested routes.
  base: "/",
  plugins: [react()],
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
